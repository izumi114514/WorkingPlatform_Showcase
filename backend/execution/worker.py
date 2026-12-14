"""启动后台执行、模型调用和结果写入队列。"""

import json
import os
import re
import threading
import uuid

import accounts
import agent_runtime
import environment_check
import prompt_library
import store_ops
from backend import provider_config
from backend import runtime
from backend.workspace import paths
from backend.execution import job_queue
from backend.workspace import directories
from backend.workspace import media_assets
from backend.workspace import profiles


class LaunchRefused(ValueError):
    """启动前的最后确认没通过：任务已被切断、删除、换人或转审批。卡片已是正确状态，不算报错。"""


def confirm_launch(req_data, from_page):
    """启动模型前的最后确认（规则在 launch-gate.js confirmLaunch）。"""
    reason = store_ops.run("confirmLaunch", {
        "taskId": str((req_data.get("task") or {}).get("id") or ""),
        "logId": str(req_data.get("logId") or ""),
        "memberId": str((req_data.get("member") or {}).get("id") or ""),
        "manual": from_page,
        "approved": bool(req_data.get("approvalGranted") or req_data.get("supervisorApproval")),
        "resume": bool(req_data.get("roundResumeJobId")),
        "resumeFolderName": str(req_data.get("resumeFolderName") or ""),
    })
    if reason:
        raise LaunchRefused(reason)


def launch_background_agent_job(req_data, dotenv, trigger_source="manual", scheduled_slot="", fallback_providers=None,
                                from_page=False):
    """同一手动请求或定时槽位只登记一次；后台线程独立运行。

    最后确认和登记后台任务都在 JOB_START_LOCK 里，切断（cancellation.py）也用这把锁：
    切断先到就不会启动，启动先到切断就一定找得到后台任务。
    """
    job_queue._ensure_runtime_initialized()
    task_id = str((req_data.get("task") or {}).get("id") or "")
    log_id = str(req_data.get("logId") or "")
    approval_id = ""
    if req_data.get("approvalGranted"):
        approval_id = str(req_data.get("approvalRequestId") or "approved")
    with runtime.JOB_START_LOCK:
        if not req_data.get("roundResumeJobId"):
            with runtime.RUNTIME_LOCK:
                existing = job_queue._existing_job_locked(
                    task_id, log_id=log_id, approval_id=approval_id, scheduled_slot=scheduled_slot,
                )
                if existing:
                    return json.loads(json.dumps(existing))
        confirm_launch(req_data, from_page)
        return _launch_background_agent_job(req_data, dotenv, trigger_source, scheduled_slot, fallback_providers, approval_id)


def quality_recheck_dir(req_data):
    """「只重新质检」要看的成品目录；不是重新质检返回空字符串。"""
    recheck = req_data.get("qualityRecheck")
    if not isinstance(recheck, dict):
        return ""
    folder = str(recheck.get("folderName") or "")
    target = paths._run_output_path(runtime.ws_root(), str(recheck.get("workspaceDir") or ""), folder)
    if not folder or not os.path.isdir(target):
        raise ValueError("上一版成品已被清理，无法重新质检，请重新执行。")
    if not isinstance(req_data.get("qualityCheck"), dict):
        raise ValueError("没有设置质检员，无法重新质检。")
    return target


def _task_requires_remotion(task, categories):
    if not isinstance(task, dict):
        return False
    cat_id = str(task.get("categoryId") or "").strip()
    if cat_id == "cat_remotion":
        return True
    cat_name = str(task.get("categoryName") or "").strip()
    if cat_name and re.search(r"动效视频|remotion", cat_name, re.IGNORECASE):
        return True
    if cat_id and isinstance(categories, (list, tuple)):
        for cat in categories:
            if isinstance(cat, dict) and str(cat.get("id") or "").strip() == cat_id:
                if re.search(r"动效视频|remotion", str(cat.get("name") or ""), re.IGNORECASE):
                    return True
    return False


def _launch_background_agent_job(req_data, dotenv, trigger_source, scheduled_slot, fallback_providers, approval_id):
    provider = provider_config.normalize_provider(req_data.get("provider"))
    model = str(req_data.get("model") or "").strip()
    local_tts = str(
        (req_data.get("member") or {}).get("modelMode") or req_data.get("modelMode") or ""
    ).strip().lower() == "local_tts"
    if not model:
        if not local_tts:
            raise ValueError("未指定执行模型 ID，请先在「配置模型」拉取并添加")
        model = "local_piper"

    task_preview = dict(req_data.get("task") or {})
    if isinstance(req_data.get("categories"), list):
        cats_preview = req_data.get("categories")
    else:
        try:
            cats_preview = provider_config.store_categories()
        except Exception:
            cats_preview = []
    if _task_requires_remotion(task_preview, cats_preview):
        remotion_err = environment_check.remotion_missing_message()
        if remotion_err:
            raise ValueError(remotion_err)

    if local_tts:
        api_key, base_url = "", ""
    else:
        api_key, base_url = provider_config.resolve_provider_credentials(provider, req_data, dotenv, fallback_providers=fallback_providers)

    member = dict(req_data.get("member") or {})
    task = dict(req_data.get("task") or {})
    safe_dir, target_dir = directories.resolve_member_workspace(member.get("workspaceDir") or member.get("id") or "ai_agent")
    member["workspaceDir"] = safe_dir
    _, outputs_dir, logs_dir = directories.ensure_member_workspace_structure(target_dir)
    if member.get("name"):
        profiles.write_member_profile_files(target_dir, member, None)

    round_number, step_number = directories.resolve_round_and_step(req_data, task)
    resume_job_id = str(req_data.get("roundResumeJobId") or "")
    recheck_dir = quality_recheck_dir(req_data)
    round_checkpoint = None
    round_extension_used = False
    if resume_job_id:
        with runtime.RUNTIME_LOCK:
            old_job = runtime._jobs_store.get(resume_job_id)
            if (not old_job or old_job.get("taskId") != task.get("id") or not runtime._job_is_mine(old_job)
                    or (old_job.get("logId") and old_job["logId"] != str(req_data.get("logId") or ""))
                    or old_job.get("memberId") != str(member.get("id") or "")
                    or old_job.get("workspaceDir") != safe_dir or old_job.get("provider") != provider
                    or old_job.get("model") != model):
                raise ValueError("续跑需要原任务、执行员工和模型。")
            if old_job.get("roundExtensionUsed") and old_job.get("status") not in ("cancelling", "cancelled"):
                return json.loads(json.dumps(old_job))
            if not job_queue._pending_rounds(old_job) or resume_job_id in runtime._job_cancel_events:
                raise ValueError("追加轮次申请当前不可续跑，请稍后刷新。")
            try:
                with open(job_queue._round_checkpoint_path(resume_job_id), encoding="utf-8") as source:
                    round_checkpoint = json.load(source)
            except (OSError, ValueError) as exc:
                raise ValueError("追加轮次的执行断点已丢失，请重新执行任务。") from exc
            if round_checkpoint.get("taskSnapshot") != job_queue._round_task_snapshot(task):
                raise ValueError("任务内容或引用已修改，请按新内容重新执行。")
            if round_checkpoint.get("baseUrl") != base_url:
                raise ValueError("模型服务地址已更改，请按新配置重新执行。")
            task_output_dir = job_queue._round_output_dir(old_job)
            folder_name = old_job["folderName"]
            round_number, step_number = old_job["roundNumber"], old_job["stepNumber"]
            trigger_source, scheduled_slot = old_job["triggerSource"], old_job["scheduledSlot"]
            round_extension_used = True
    elif recheck_dir:
        # 只重新质检：看的是上一次执行的成品，不新建目录；folderName 留空，取消时就不会把那份成品清掉
        folder_name, task_output_dir = "", recheck_dir
    else:
        folder_name, task_output_dir = directories.create_task_output_dir(
            outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
        )
        if req_data.get("approvalGranted"):
            with runtime.RUNTIME_LOCK:
                round_extension_used = any(
                    job.get("roundExtensionUsed") and job.get("taskId") == task.get("id")
                    and job.get("roundNumber") == round_number and runtime._job_is_mine(job) for job in runtime._jobs_store.values()
                )
    resume_report = agent_runtime.load_report_checkpoint(
        outputs_dir, str(req_data.get("resumeFolderName") or ""), task, member.get("id"),
    )

    now = runtime._now_ms()
    job_id = resume_job_id or f"job_{uuid.uuid4().hex[:12]}"
    cancel_event = threading.Event()
    job_record = {
        "jobId": job_id,
        "taskId": str(task.get("id") or ""),
        "taskTitle": str(task.get("title") or ""),
        "logId": str(req_data.get("logId") or ""),
        "groupStepId": str(task.get("groupStepId") or ""),
        "groupRunId": str(task.get("groupRunId") or ""),
        "roundNumber": round_number,
        "stepNumber": step_number,
        "status": "running",
        "triggerSource": trigger_source,
        "scheduledSlot": str(scheduled_slot or ""),
        "startedAt": now,
        "endedAt": None,
        "updatedAt": now,
        "liveStage": "已启动后台执行线程...",
        "reconciledAt": 0,  # 显式记为未结算：重启时不会被当成升级前的旧记录直接跳过
        "toolSteps": [],
        "result": None,
        "error": "",
        "memberId": str(member.get("id") or ""),
        "memberName": str(member.get("name") or "AI 员工"),
        "memberRole": str(member.get("role") or ""),
        "provider": provider,
        "model": model,
        "workspaceDir": safe_dir,
        "folderName": folder_name,
        "account": runtime.current_account_name(),
        **({"approvalRequestId": approval_id} if approval_id else {}),
        **({"roundExtensionUsed": True} if round_extension_used else {}),
    }

    with runtime.RUNTIME_LOCK:
        if round_checkpoint:
            old_job = runtime._jobs_store.get(job_id)
            if not old_job or not job_queue._pending_rounds(old_job):
                if old_job and old_job.get("roundExtensionUsed") and old_job["status"] not in ("cancelling", "cancelled"):
                    return json.loads(json.dumps(old_job))
                raise ValueError("追加轮次申请已处理。")
            job_record.update(startedAt=old_job["startedAt"], toolSteps=round_checkpoint["toolSteps"],
                              liveStage="已批准追加轮次，恢复执行中…", roundExtensionUsed=True,
                              roundDecisionNote=str(req_data.get("roundApprovalNote") or "")[:1500])
        runtime._jobs_store[job_id] = job_record
        runtime._job_cancel_events[job_id] = cancel_event
        try:
            job_queue._save_jobs_locked()
        except OSError:
            runtime._job_cancel_events.pop(job_id, None)
            if round_checkpoint:
                runtime._jobs_store[job_id] = old_job
            else:
                runtime._jobs_store.pop(job_id, None)
            raise

    system_instruction = str(req_data.get("systemInstruction") or "")
    user_prompt = str(req_data.get("prompt") or "")
    raw_tts_script = str(req_data.get("ttsScript") or "")
    raw_video_prompt = str(req_data.get("videoPrompt") or "")
    task, user_prompt, raw_tts_script, raw_video_prompt = prompt_library.apply_bound_prompt_to_request(
        runtime.ws_root(), task, user_prompt, raw_tts_script, raw_video_prompt
    )
    quality_config = req_data.get("qualityCheck") if isinstance(req_data.get("qualityCheck"), dict) else None
    quality_prompt = user_prompt
    if req_data.get("qualityRetry") and str(req_data.get("modelMode") or "text") == "text":
        previous_folder = os.path.basename(str(req_data.get("previousFolderName") or "").strip())
        previous_text = agent_runtime.previous_version_text(os.path.join(outputs_dir, previous_folder)) if previous_folder else ""
        user_prompt = "\n\n".join(part for part in (user_prompt, previous_text) if part)
    permission_level = str(member.get("permissionLevel") or "ask_important")
    supervisor_approval = bool(req_data.get("supervisorApproval"))
    if supervisor_approval and permission_level == "ask_all":
        permission_level = "ask_important"
    approval_granted = bool(req_data.get("approvalGranted")) and not supervisor_approval

    def _on_progress(stage_text, steps):
        agent_runtime.check_execution_cancelled()
        with runtime.RUNTIME_LOCK:
            cur = runtime._jobs_store.get(job_id)
            if not cur or cur.get("status") != "running":
                return
            cur["liveStage"] = str(stage_text or "")
            if isinstance(steps, list):
                cur["toolSteps"] = list(steps)
            cur["updatedAt"] = runtime._now_ms()
            try:
                job_queue._save_jobs_locked()
            except OSError:
                pass

    job_account = accounts.current()
    workspaces_root = runtime.ws_root()

    def _worker():
        # 后台线程不继承请求线程的账号：显式切到发起这次执行的账号，结算和员工名单都读写它的数据
        with accounts.use(job_account):
            _run_worker()

    def _run_worker():
        tag = "定时任务" if trigger_source == "schedule" else "后台任务"
        print(f"[{tag}开始] {job_record['taskTitle']} → {job_record['memberName']} ({model}) [job={job_id}]")
        agent_runtime.set_execution_cancel_event(cancel_event)
        try:
            agent_runtime.check_execution_cancelled()
            provider_fallback = fallback_providers or provider_config.store_providers()
            result = {
                "ok": True, "text": "", "model": model, "provider": provider, "files": [], "toolSteps": [],
            } if recheck_dir else agent_runtime.run_agent_task(
                provider=provider,
                api_key=api_key,
                base_url=base_url,
                native_base_url=str(req_data.get("dashscopeUrl") or (provider_fallback.get("aliyun") or {}).get("dashscopeUrl") or ""),
                model=model,
                reasoning_effort=str(req_data.get("reasoningEffort") or ""),
                system_instruction=system_instruction,
                user_prompt=user_prompt,
                sandbox_root=task_output_dir,
                workspace_dir=safe_dir,
                folder_name=folder_name,
                member=member,
                task=task,
                permission_level=permission_level,
                approval_granted=approval_granted,
                on_progress=_on_progress,
                resume_report=resume_report,
                retry_note=str(req_data.get("retryNote") or ""),
                is_image_model=bool(member.get("isImageModel") or member.get("modelMode") == "image"),
                model_mode=str(member.get("modelMode") or req_data.get("modelMode") or ("image" if member.get("isImageModel") else "text")),
                tts_voice=str(req_data.get("ttsVoice") or member.get("ttsVoice") or "Kore"),
                tts_script=raw_tts_script,
                tts_style=str(req_data.get("ttsStyle") or ""),
                tts_output_mode=str(req_data.get("ttsOutputMode") or (task or {}).get("audioOutputMode") or "separate"),
                video_prompt=raw_video_prompt,
                video_prompt_items=media_assets.load_video_prompt_items(req_data),
                video_size=str(req_data.get("videoSize") or member.get("videoSize") or "1280*720"),
                video_duration=int(req_data.get("videoDuration") or member.get("videoDuration") or 5),
                source_output_dir=provider_config.resolve_source_output_dir(req_data),
                source_file=str(req_data.get("sourceFile") or (task or {}).get("sourceFile") or ""),
                member_outputs_dir=outputs_dir,
                previous_folder_name=str(req_data.get("previousFolderName") or ""),
                input_workspaces_root=workspaces_root,
                input_resume_folder=str(req_data.get("resumeFolderName") or ""),
                narration_credentials=lambda engine: provider_config._narration_provider_credentials(engine, req_data, dotenv, provider_fallback),
                narration_voices=provider_config.store_narration_voices(),
                image_enabled_models=provider_config._effective_image_enabled_models(provider_fallback, dotenv, provider_config.store_image_gen_settings()),
                image_gen_settings=provider_config.store_image_gen_settings(),
                briefing_motion=provider_config.store_briefing_motion(),
                library_check=provider_config.store_library_check(task),
                round_number=round_number,
                step_number=step_number,
                team_members=req_data.get("teamMembers") if isinstance(req_data.get("teamMembers"), list) else provider_config.store_members(),
                categories=req_data.get("categories") if isinstance(req_data.get("categories"), list) else provider_config.store_categories(),
                allow_round_approval=not round_extension_used,
                round_checkpoint=round_checkpoint,
                round_approval_note=str(req_data.get("roundApprovalNote") or "")[:1500],
            )
            round_request = result.pop("_roundCheckpoint", None)
            # AI 质检：要审批或已报错的先交给人，不质检
            if quality_config and not result.get("approvalRequest") and not result.get("errorReport"):
                reply_text = (req_data.get("qualityRecheck") or {}).get("output") if recheck_dir else result.get("text")
                quality = agent_runtime.run_quality_check(
                    quality_config,
                    lambda name: provider_config.resolve_provider_credentials(name, {}, dotenv, fallback_providers=provider_fallback),
                    task_output_dir, quality_prompt, reply_text=reply_text, member=member, on_progress=_on_progress,
                )
                result["qualityCheck"] = quality
                if quality["reportFile"]:
                    result["files"] = list(result.get("files") or []) + [quality["reportFile"]]
            directories.append_workspace_log(logs_dir, {
                "event": "agent_quality_recheck" if recheck_dir else "agent_task_executed",
                "jobId": job_id,
                "triggerSource": trigger_source,
                "taskId": task.get("id", ""),
                "taskTitle": task.get("title", ""),
                "provider": provider,
                "model": model,
                "folderName": folder_name,
                "filesCount": len(result.get("files") or []),
                "toolStepsCount": len(result.get("toolSteps") or []),
            })
            end_ts = runtime._now_ms()
            error_report = result.get("errorReport")
            with runtime.RUNTIME_LOCK:
                agent_runtime.check_execution_cancelled()
                cur = runtime._jobs_store.get(job_id)
                if cur:
                    if round_request:
                        round_request["taskSnapshot"] = job_queue._round_task_snapshot(task)
                        round_request["baseUrl"] = base_url
                        job_queue._atomic_write_json(job_queue._round_checkpoint_path(job_id), round_request)
                        result["roundExtensionRounds"] = round_request["extraRounds"]
                    cur["status"] = "failed" if error_report else "completed"
                    cur["result"] = result
                    cur["error"] = str(error_report.get("reason") or "任务未完成") if error_report else ""
                    cur["toolSteps"] = list(result.get("toolSteps") or [])
                    cur["liveStage"] = "执行报错" if error_report else "等待人工审批" if result.get("approvalRequest") else "执行完成"
                    cur["endedAt"] = end_ts
                    cur["updatedAt"] = end_ts
                    job_queue._save_jobs_locked()
            if error_report:
                print(f"[{tag}报错] {job_record['taskTitle']} [job={job_id}]: {error_report.get('reason', '任务未完成')}")
            else:
                print(f"[{tag}结束] {job_record['taskTitle']} [job={job_id}] 成品 {len(result.get('showcaseFiles') or [])} 份")
        except agent_runtime.AgentCancelled:
            pass
        except Exception as exc:
            end_ts = runtime._now_ms()
            err_text = str(exc)
            with runtime.RUNTIME_LOCK:
                cur = runtime._jobs_store.get(job_id)
                if cur and not cancel_event.is_set():
                    cur["status"] = "failed"
                    cur["error"] = err_text
                    cur["liveStage"] = "执行报错"
                    cur["endedAt"] = end_ts
                    cur["updatedAt"] = end_ts
                    job_queue._save_jobs_locked()
            print(f"[{tag}报错] {job_record['taskTitle']} [job={job_id}]: {err_text}")
        finally:
            agent_runtime.set_execution_cancel_event(None)
            with runtime.RUNTIME_LOCK:
                if cancel_event.is_set() and job_id in runtime._jobs_store:
                    job_queue._settle_cancelled_job(runtime._jobs_store[job_id])
                    job_queue._save_jobs_locked()
                runtime._job_cancel_events.pop(job_id, None)
                if round_checkpoint:
                    job_queue._remove_round_checkpoint(job_id)
            runtime.request_reconcile()

    t = threading.Thread(target=_worker, name=f"agent-{job_id}", daemon=True)
    try:
        t.start()
    except (OSError, RuntimeError) as exc:
        with runtime.RUNTIME_LOCK:
            end_ts = runtime._now_ms()
            job_record.update(status="failed", error=f"无法启动后台执行：{exc}",
                              liveStage="执行报错", endedAt=end_ts, updatedAt=end_ts)
            runtime._job_cancel_events.pop(job_id, None)
            job_queue._save_jobs_locked()
    runtime.request_reconcile()
    return json.loads(json.dumps(job_record))
