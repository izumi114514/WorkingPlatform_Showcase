"""同步执行、后台提交与旧定时接口。"""


import agent_runtime
import prompt_library
from backend import provider_config
from backend import runtime
from backend.execution import worker
from backend.workspace import directories
from backend.workspace import media_assets
from backend.workspace import profiles


class AgentAPI:
    def _handle_agent_execute(self, req_data, dotenv):
        try:
            provider = provider_config.normalize_provider(req_data.get("provider"))
            model = str(req_data.get("model") or "").strip()
            local_tts = str(
                (req_data.get("member") or {}).get("modelMode") or req_data.get("modelMode") or ""
            ).strip().lower() == "local_tts"
            if not model:
                if not local_tts:
                    self._send_json(400, {"error": {"message": "未指定执行模型 ID，请先在「配置模型」拉取并添加"}})
                    return
                model = "local_piper"

            if local_tts:
                api_key, base_url = "", ""
            else:
                try:
                    api_key, base_url = provider_config.resolve_provider_credentials(provider, req_data, dotenv)
                except ValueError as exc:
                    self._send_json(400, {"error": {"message": str(exc)}})
                    return

            member = req_data.get("member") or {}
            task = req_data.get("task") or {}
            safe_dir, target_dir = directories.resolve_member_workspace(member.get("workspaceDir") or member.get("id") or "ai_agent")
            member["workspaceDir"] = safe_dir
            _, outputs_dir, logs_dir = directories.ensure_member_workspace_structure(target_dir)
            if member.get("name"):
                profiles.write_member_profile_files(target_dir, member, None)

            round_number, step_number = directories.resolve_round_and_step(req_data, task)
            folder_name, task_output_dir = directories.create_task_output_dir(
                outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
            )
            resume_report = agent_runtime.load_report_checkpoint(
                outputs_dir, str(req_data.get("resumeFolderName") or ""), task, member.get("id"),
            )

            provider_fallback = provider_config.store_providers()
            sync_user_prompt = str(req_data.get("prompt") or "")
            raw_tts_script = str(req_data.get("ttsScript") or "")
            raw_video_prompt = str(req_data.get("videoPrompt") or "")
            task, sync_user_prompt, raw_tts_script, raw_video_prompt = prompt_library.apply_bound_prompt_to_request(
                runtime.ws_root(), task, sync_user_prompt, raw_tts_script, raw_video_prompt
            )
            result = agent_runtime.run_agent_task(
                provider=provider,
                api_key=api_key,
                base_url=base_url,
                native_base_url=str(req_data.get("dashscopeUrl") or (provider_fallback.get("aliyun") or {}).get("dashscopeUrl") or ""),
                model=model,
                reasoning_effort=str(req_data.get("reasoningEffort") or ""),
                system_instruction=str(req_data.get("systemInstruction") or ""),
                user_prompt=sync_user_prompt,
                sandbox_root=task_output_dir,
                workspace_dir=safe_dir,
                folder_name=folder_name,
                member=member,
                task=task,
                permission_level=str(member.get("permissionLevel") or "ask_important"),
                approval_granted=bool(req_data.get("approvalGranted")),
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
                input_workspaces_root=runtime.ws_root(),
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
            )

            directories.append_workspace_log(logs_dir, {
                "event": "agent_task_executed",
                "taskId": task.get("id", ""),
                "taskTitle": task.get("title", ""),
                "provider": provider,
                "model": model,
                "folderName": folder_name,
                "filesCount": len(result.get("files") or []),
                "toolStepsCount": len(result.get("toolSteps") or []),
            })

            result["roundNumber"] = round_number
            result["stepNumber"] = step_number
            self._send_json(200, result)
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(502, {"error": {"message": str(exc)}})

    def _handle_agent_start(self, req_data, dotenv):
        try:
            slot = str(req_data.get("scheduledSlot") or "")
            job = worker.launch_background_agent_job(
                req_data, dotenv, trigger_source="schedule" if slot else "manual", scheduled_slot=slot,
                from_page=True,
            )
            self._send_json(200, {"ok": True, "job": job})
        except worker.LaunchRefused as exc:
            self._send_json(409, {"error": {"message": str(exc), "code": "launch_refused"}})
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(502, {"error": {"message": str(exc)}})

    def _handle_scheduler_sync(self, req_data):
        # 旧版页面仍会调用；定时任务现在直接读取本地数据库，无需同步
        self._send_json(200, {"ok": True, "scheduledCount": 0, "serverTime": runtime._now_ms(), "obsolete": True})
