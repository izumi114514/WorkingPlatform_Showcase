"""工作目录与员工档案接口。"""

import datetime
import json
import os

import agent_runtime
from backend.workspace import directories
from backend.workspace import member_trash
from backend.workspace import profiles, paths


class WorkspaceAPI:
    def _handle_workspace_api(self, clean_path, req_data):
        try:
            if clean_path == "/api/workspace/sync":
                member = req_data.get("member") or {}
                safe_dir, target_dir = directories.resolve_member_workspace(member.get("workspaceDir") or member.get("id"))
                member["workspaceDir"] = safe_dir

                renamed_from = ""
                prev_raw = (req_data.get("previousWorkspaceDir") or "").strip()
                if prev_raw:
                    prev_safe, prev_dir = directories.resolve_member_workspace(prev_raw)
                    if prev_safe != safe_dir and directories.merge_or_rename_workspace(prev_dir, target_dir):
                        renamed_from = prev_safe

                outputs_count = profiles.write_member_profile_files(target_dir, member, req_data.get("logEvent"))
                if renamed_from:
                    _, _, logs_dir = directories.ensure_member_workspace_structure(target_dir)
                    directories.append_workspace_log(logs_dir, {
                        "event": "workspace_renamed",
                        "from": renamed_from,
                        "to": safe_dir,
                        "name": member.get("name", ""),
                    })

                self._send_json(200, {
                    "ok": True,
                    "workspaceDir": safe_dir,
                    "workspacePath": f"workspaces/{safe_dir}",
                    "renamedFrom": renamed_from,
                    "outputsCount": outputs_count,
                })
                return

            if clean_path == "/api/workspace/save-output":
                member = req_data.get("member") or {}
                task = req_data.get("task") or {}
                output_text = str(req_data.get("output") or "")
                clean_text, signals = agent_runtime.parse_delivery_reply(output_text)
                problem = agent_runtime.text_delivery_problem(clean_text)
                if agent_runtime.requires_word_file(task) or signals or problem or not clean_text:
                    reason = problem or "这次回复没有可归档的正文或任务要求的成品。"
                    self._send_json(422, {"ok": False, "error": {"message": reason}})
                    return
                model_id = str(req_data.get("model") or "")
                safe_dir, target_dir = directories.resolve_member_workspace(member.get("workspaceDir") or member.get("id"))
                member["workspaceDir"] = safe_dir
                _, outputs_dir, logs_dir = directories.ensure_member_workspace_structure(target_dir)
                if member.get("name"):
                    profiles.write_member_profile_files(target_dir, member, None)

                round_number, step_number = directories.resolve_round_and_step(req_data, task)
                folder_name, task_output_dir = directories.create_task_output_dir(
                    outputs_dir, task.get("title"), round_number=round_number, step_number=step_number,
                )
                showcase_dir = os.path.join(task_output_dir, "结果展示")
                process_dir = os.path.join(task_output_dir, "过程资料")
                os.makedirs(showcase_dir, exist_ok=True)
                os.makedirs(process_dir, exist_ok=True)

                with open(os.path.join(showcase_dir, "结果说明.md"), "w", encoding="utf-8") as fh:
                    fh.write(f"# {task.get('title') or '未命名任务'}\n\n{clean_text}\n")

                task_code = str(task.get("taskCode") or "").strip()
                task_level_label = "子任务（S）" if task.get("taskLevel") == "sub" else "主任务（M）"
                md_lines = [
                    f"# {task.get('title') or '未命名任务'}（完整执行留档）",
                    "",
                    f"- **任务编号**：`{task_code or '未编号'}`（{task_level_label}）",
                    f"- **执行员工**：{member.get('name') or 'AI 员工'}（{member.get('role') or ''}）",
                    f"- **使用模型**：`{model_id or '未知'}`",
                    f"- **产出时间**：{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
                    f"- **结果展示目录**：`workspaces/{safe_dir}/outputs/{folder_name}/结果展示/`",
                    "",
                    "---",
                    "",
                    output_text,
                    "",
                ]
                with open(os.path.join(process_dir, "output.md"), "w", encoding="utf-8") as fh:
                    fh.write("\n".join(md_lines))

                meta = {
                    "taskId": task.get("id", ""),
                    "taskCode": task_code,
                    "taskLevel": "sub" if task.get("taskLevel") == "sub" else "main",
                    "taskTitle": task.get("title", ""),
                    "memberId": member.get("id", ""),
                    "memberEmployeeId": str(member.get("employeeId") or ""),
                    "memberName": member.get("name", ""),
                    "model": model_id,
                    "folderName": folder_name,
                    "showcaseFiles": ["结果展示/结果说明.md"],
                    "files": ["结果展示/结果说明.md", "过程资料/output.md"],
                    "savedAt": datetime.datetime.now().isoformat(timespec="seconds"),
                }
                with open(os.path.join(process_dir, "meta.json"), "w", encoding="utf-8") as fh:
                    json.dump(meta, fh, ensure_ascii=False, indent=2)

                directories.append_workspace_log(logs_dir, {
                    "event": "task_output_saved",
                    "taskId": task.get("id", ""),
                    "taskTitle": task.get("title", ""),
                    "model": model_id,
                    "relativePath": f"workspaces/{safe_dir}/outputs/{folder_name}/结果展示/结果说明.md",
                })

                self._send_json(200, {
                    "ok": True,
                    "folderName": folder_name,
                    "fileName": "结果说明.md",
                    "relativePath": f"workspaces/{safe_dir}/outputs/{folder_name}/结果展示/结果说明.md",
                })
                return

            if clean_path == "/api/agent/fonts/open-folder":
                os.makedirs(agent_runtime.FONTS_DIR, exist_ok=True)
                directories.open_folder_in_os(agent_runtime.FONTS_DIR)
                self._send_json(200, {"ok": True, "path": agent_runtime.FONTS_DIR})
                return

            if clean_path == "/api/workspace/open":
                safe_dir, target_dir = directories.resolve_member_workspace(req_data.get("workspaceDir"))
                subfolder = str(req_data.get("subfolder") or "").strip()
                folder_name = paths.sanitize_segment(req_data.get("folderName") or "", fallback="")
                directories.ensure_member_workspace_structure(target_dir)
                open_path = target_dir
                if req_data.get("requireShowcase"):
                    outputs_real = os.path.realpath(os.path.join(target_dir, "outputs"))
                    showcase = os.path.realpath(os.path.join(outputs_real, folder_name, agent_runtime.SHOWCASE_DIR))
                    if (
                        subfolder != "outputs"
                        or not folder_name
                        or not showcase.startswith(outputs_real + os.sep)
                        or not any(entry["size"] for entry in agent_runtime.list_sandbox_files(showcase))
                    ):
                        self._send_json(404, {"error": {"message": "该次交付的文件不存在或已移走。"}})
                        return
                    open_path = showcase
                elif subfolder in ("profile", "outputs", "logs"):
                    open_path = os.path.join(target_dir, subfolder)
                    if subfolder == "outputs" and folder_name:
                        outputs_real = os.path.realpath(open_path)
                        candidate = os.path.realpath(os.path.join(outputs_real, folder_name))
                        if candidate.startswith(outputs_real + os.sep) and os.path.isdir(candidate):
                            showcase_candidate = os.path.join(candidate, "结果展示")
                            if os.path.isdir(showcase_candidate) and not req_data.get("preferRoot"):
                                open_path = showcase_candidate
                            else:
                                open_path = candidate

                directories.open_folder_in_os(open_path)

                self._send_json(200, {"ok": True, "path": open_path})
                return

            if clean_path == "/api/workspace/trash-member":
                result = member_trash.trash_member(str(req_data.get("memberId") or ""), req_data.get("workspaceDir"))
                self._send_json(200, {"ok": True, **result})
                return

            if clean_path == "/api/workspace/restore-member":
                self._send_json(200, {"ok": True, **member_trash.restore_member(str(req_data.get("trashId") or ""))})
                return

            if clean_path == "/api/workspace/purge-members":
                trash_ids = [str(item) for item in req_data.get("trashIds") or []]
                self._send_json(200, {"ok": True, **member_trash.purge_members(trash_ids)})
                return

            if clean_path == "/api/workspace/delete":
                safe_dir, target_dir = directories.resolve_member_workspace(req_data.get("workspaceDir"))
                if req_data.get("deleteFiles"):
                    raise ValueError("页面还是旧版本，请刷新后再删除。")
                emp_id = profiles.normalize_employee_id(req_data.get("employeeId"))
                member_name = str(req_data.get("memberName") or "").strip()
                member_id = str(req_data.get("memberId") or "").strip()

                # 若请求未传 employeeId，尝试在删除前从 profile.json 补读一次
                if not emp_id and os.path.isdir(target_dir):
                    prof_path = os.path.join(target_dir, "profile", "profile.json")
                    if os.path.isfile(prof_path):
                        try:
                            with open(prof_path, "r", encoding="utf-8") as fh:
                                prof_data = json.load(fh)
                            emp_id = profiles.normalize_employee_id(prof_data.get("employeeId"))
                            if not member_name:
                                member_name = str(prof_data.get("name") or "").strip()
                            if not member_id:
                                member_id = str(prof_data.get("id") or "").strip()
                        except Exception:
                            pass

                if emp_id:
                    profiles.upsert_member_id_registry({
                        "employeeId": emp_id,
                        "id": member_id,
                        "name": member_name,
                        "workspaceDir": safe_dir,
                    }, status="deleted")

                if os.path.isdir(target_dir):
                    profile_dir, _, logs_dir = directories.ensure_member_workspace_structure(target_dir)
                    id_line = f"员工永久 ID：{emp_id}（编号已永久保留，不会被新员工复用）\n" if emp_id else ""
                    archived_note = (
                        f"该员工（{member_name or safe_dir}）已于 {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} 从工作台人员列表移除。\n"
                        + id_line
                        + "根据负责人选择，其历史档案与产出资料已完整保留在此工作目录中。\n"
                    )
                    with open(os.path.join(profile_dir, "ARCHIVED.txt"), "w", encoding="utf-8") as fh:
                        fh.write(archived_note)
                    directories.append_workspace_log(logs_dir, {"event": "member_deleted_files_retained", "employeeId": emp_id})
                self._send_json(200, {"ok": True, "deleted": False, "workspaceDir": safe_dir, "employeeId": emp_id})
                return
        except ValueError as exc:
            self._send_json(400, {"error": {"message": str(exc)}})
        except Exception as exc:
            self._send_json(500, {"error": {"message": f"员工工作目录操作失败: {exc}"}})
