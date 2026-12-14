"""员工编号注册表及档案写入。"""

import base64
import datetime
import json
import os
import re
import time

from backend import runtime
from backend.execution import job_queue
from backend.workspace import directories


def normalize_employee_id(raw):
    if raw is None or raw == "":
        return ""
    cleaned = str(raw).strip().lstrip("#")
    if not re.fullmatch(r"\d{1,4}", cleaned):
        return ""
    num = int(cleaned)
    if num < 0 or num > 9999:
        return ""
    return f"{num:04d}"


def load_member_id_registry():
    registry_file = runtime.account_paths().member_registry_file
    with runtime.RUNTIME_LOCK:
        if os.path.isfile(registry_file):
            try:
                with open(registry_file, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    recs = data.get("records") if isinstance(data.get("records"), dict) else {}
                    next_id = int(data.get("nextId") or 0)
                    return {"nextId": max(0, next_id), "records": recs}
            except Exception:
                pass
        return {"nextId": 0, "records": {}}


def upsert_member_id_registry(member, status="active", files_deleted=False):
    if not isinstance(member, dict):
        return
    emp_id = normalize_employee_id(member.get("employeeId"))
    if not emp_id:
        return
    now_iso = datetime.datetime.now().isoformat(timespec="seconds")
    now_ms = int(time.time() * 1000)
    registry_file = runtime.account_paths().member_registry_file
    with runtime.RUNTIME_LOCK:
        reg = {"nextId": 0, "records": {}}
        if os.path.isfile(registry_file):
            try:
                with open(registry_file, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                if isinstance(loaded, dict):
                    reg["nextId"] = max(0, int(loaded.get("nextId") or 0))
                    if isinstance(loaded.get("records"), dict):
                        reg["records"] = loaded["records"]
            except Exception:
                pass

        prev = reg["records"].get(emp_id) if isinstance(reg["records"].get(emp_id), dict) else {}
        history = list(prev.get("nameHistory") or [])
        cur_name = str(member.get("name") or prev.get("name") or "").strip()
        if cur_name and cur_name not in history:
            history.append(cur_name)

        next_status = "deleted" if status == "deleted" else "active"
        reg["records"][emp_id] = {
            "employeeId": emp_id,
            "memberId": str(member.get("id") or prev.get("memberId") or ""),
            "name": cur_name,
            "nameHistory": history,
            "type": str(member.get("type") or prev.get("type") or "human"),
            "rank": str(member.get("rank") or prev.get("rank") or "specialist"),
            "workspaceDir": str(member.get("workspaceDir") or prev.get("workspaceDir") or ""),
            "status": next_status,
            "filesDeleted": bool(files_deleted) if next_status == "deleted" else False,
            "createdAt": member.get("createdAt") or prev.get("createdAt") or now_ms,
            "updatedAt": now_ms,
            "updatedAtIso": now_iso,
            "deletedAt": (prev.get("deletedAt") or now_ms) if next_status == "deleted" else None,
        }
        reg["nextId"] = max(int(reg.get("nextId") or 0), int(emp_id) + 1)
        try:
            job_queue._atomic_write_json(registry_file, reg)
        except OSError:
            pass


def write_member_profile_files(member_dir_path, member, log_event=None):
    profile_dir, outputs_dir, logs_dir = directories.ensure_member_workspace_structure(member_dir_path)

    # 1. 保存结构化 profile.json（头像单独保存为图片文件，JSON 仅记路径）
    avatar_data = member.get("avatarImage") or ""
    avatar_file = os.path.join(profile_dir, "avatar.jpg")
    has_avatar_file = False
    if isinstance(avatar_data, str) and avatar_data.startswith("data:image/") and "," in avatar_data:
        try:
            b64_part = avatar_data.split(",", 1)[1]
            with open(avatar_file, "wb") as img_fh:
                img_fh.write(base64.b64decode(b64_part))
            has_avatar_file = True
        except Exception:
            has_avatar_file = False
    elif os.path.isfile(avatar_file):
        try:
            os.remove(avatar_file)
        except OSError:
            pass

    rank_val = "manager" if member.get("rank") == "manager" else "specialist"
    rank_label = "主管" if rank_val == "manager" else "专员"
    is_ai = member.get("type") == "ai"
    pub_perm = ("auto_execute" if member.get("publishPermission") == "auto_execute" else "auto_create") if is_ai else None
    approval_perm = ("auto_approve" if member.get("managerApprovalPermission") == "auto_approve" else "human_approve") if is_ai else None

    emp_id = normalize_employee_id(member.get("employeeId"))
    profile_payload = {
        "id": member.get("id", ""),
        "employeeId": emp_id,
        "name": member.get("name", ""),
        "rank": rank_val,
        "role": member.get("role") or rank_label,
        "type": member.get("type", "human"),
        "bio": member.get("bio", ""),
        "defaultModel": member.get("defaultModel"),
        "modelMode": member.get("modelMode") or ("image" if member.get("isImageModel") else "text"),
        "isImageModel": bool(member.get("isImageModel") or member.get("modelMode") == "image"),
        "ttsVoice": member.get("ttsVoice") or "Kore",
        "videoSize": member.get("videoSize") or "1280*720",
        "videoDuration": int(member.get("videoDuration") or 5),
        "permissionLevel": member.get("permissionLevel"),
        "publishPermission": pub_perm,
        "managerApprovalPermission": approval_perm,
        "systemPrompt": member.get("systemPrompt", ""),
        "workspaceDir": member.get("workspaceDir", ""),
        "avatarFile": "avatar.jpg" if has_avatar_file else "",
        "updatedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    with open(os.path.join(profile_dir, "profile.json"), "w", encoding="utf-8") as fh:
        json.dump(profile_payload, fh, ensure_ascii=False, indent=2)
    if emp_id:
        upsert_member_id_registry(profile_payload, status="active")

    # 2. 保存人类可读的员工档案 README.md
    type_label = "AI 员工" if profile_payload["type"] == "ai" else "人类成员"
    title_id_bit = f" [ID {emp_id}]" if emp_id else ""
    readme_lines = [
        f"# {profile_payload['name']}{title_id_bit} — 员工档案与工作目录",
        "",
        f"- **员工永久 ID**：`{emp_id or '未分配'}`（改名与删除后均永久保留）",
        f"- **人员类型**：{type_label}",
        f"- **职级**：{rank_label}",
        f"- **简介与专长**：{profile_payload['bio'] or '暂无'}",
        f"- **专属工作目录**：`workspaces/{profile_payload['workspaceDir']}/`",
        f"- **更新时间**：{profile_payload['updatedAt']}",
        "",
        "## 目录结构",
        "",
        "- `profile/`：员工档案资料（`profile.json`、`README.md`、`avatar.jpg`）",
        "- `outputs/`：该员工任务产出资料文件夹（按任务分目录存放）",
        "- `logs/`：员工执行与变更日志（`activity.jsonl`）",
    ]
    if profile_payload["type"] == "ai":
        ai_lines = [
            "",
            "## AI 员工配置",
            "",
            f"- **默认模型**：`{profile_payload['defaultModel'] or '未配置'}`",
            f"- **模型能力类型**：`{profile_payload['modelMode']}`" + (
                f"（音色：{profile_payload['ttsVoice']}）"
                if profile_payload["modelMode"] == "tts"
                else (
                    f"（分辨率：{profile_payload['videoSize']} · 时长：{profile_payload['videoDuration']}s）"
                    if profile_payload["modelMode"] == "video"
                    else ""
                )
            ),
            f"- **执行权限**：`{profile_payload['permissionLevel'] or 'ask_important'}`",
        ]
        if rank_val == "manager":
            publish_label = "自动执行" if pub_perm == "auto_execute" else "自动建卡"
            approval_label = "自动审批" if approval_perm == "auto_approve" else "人类审批"
            ai_lines.extend([
                f"- **主管发布任务权限**：{publish_label}（`{pub_perm}`）",
                f"- **主管审批权限**：{approval_label}（`{approval_perm}`）",
            ])
        ai_lines.append(f"- **系统提示词**：{profile_payload['systemPrompt'] or '（使用工作台默认基准）'}")
        readme_lines.extend(ai_lines)

    with open(os.path.join(profile_dir, "README.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(readme_lines) + "\n")

    if log_event:
        directories.append_workspace_log(logs_dir, {"event": log_event, "name": profile_payload["name"]})

    outputs_count = 0
    try:
        outputs_count = len([x for x in os.listdir(outputs_dir) if not x.startswith(".")])
    except OSError:
        pass
    return outputs_count
