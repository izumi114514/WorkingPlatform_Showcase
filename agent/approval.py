#!/usr/bin/env python3
"""审批与发布：判断工具操作要不要审批、解析主管发布的子任务。

从 agent_runtime.py 拆出，逻辑未改。
"""

import json
import os
import re

from agent.sandbox import PROCESS_DIR, resolve_sandbox_path, scan_python_code_safety
from agent.tools_basic import _resolve_docx_target
from agent.tools_image import check_image_generation_approval
from agent.tools_video import _resolve_mp4_target, _scan_remotion_tsx_safety
from agent.tools_narration import _pending_narration_sections


PUBLISH_TASKS_BLOCK = re.compile(r"```publish_tasks\s*([\s\S]*?)```", re.I)


def check_tool_approval_needed(
    name,
    args,
    sandbox_root,
    workspace_dir,
    folder_name,
    permission_level,
    approval_granted,
):
    """
    工具层审批拦截（第一层机制，与任务紧急度无关）：
    1. 任何权限下触碰沙盒红线（越界路径、系统高危脚本）均拦截并标为 outsideSandbox=True；
    2. 权限为 ask_important（仅重要事项申请）且尚未获批时：
       - 只读检索/抓取/读文件/列目录/新建文件直接放行；
       - 运行本地 Python 脚本（run_python）或覆盖已有文件（write_file 覆盖）暂停执行并提交审批单。
    """
    if not isinstance(args, dict):
        args = {}

    # 1. 沙盒硬红线检查（哪怕 full_in_sandbox 也不允许绕过）
    if name in ("write_file", "read_file"):
        rel = args.get("relative_path") or args.get("path") or ""
        try:
            clean_rel, abs_path = resolve_sandbox_path(sandbox_root, rel)
        except ValueError as exc:
            return {
                "title": f"申请沙盒外文件访问权限（{str(rel)[:48]}）",
                "reason": str(exc) + "（触碰项目沙盒红线，必须经负责人审批）",
                "scope": str(rel)[:80] or "沙盒外路径",
                "outsideSandbox": True,
                "proposedAction": "请负责人确认是否确有必要操作沙盒外路径；建议将目标限定在当前员工产出目录内。",
            }

        # 仅重要事项申请：覆盖已有文件需审批（新建文件直接放行）
        if (
            name == "write_file"
            and permission_level == "ask_important"
            and not approval_granted
            and os.path.isfile(abs_path)
        ):
            return {
                "title": f"申请覆盖已有文件（{clean_rel}）",
                "reason": "目标文件已存在，覆盖已有成果属于重要变更动作（与任务紧急度无关），按「仅重要事项申请」规则需负责人确认。",
                "scope": f"workspaces/{workspace_dir}/outputs/{folder_name}/{clean_rel}",
                "outsideSandbox": False,
                "proposedAction": f"批准后将用最新内容覆盖 {clean_rel} 并继续完成后续步骤。",
            }

    # 语音切点待核对：走审批而不是报错，负责人一键确认后即可出片
    if name == "render_remotion_video" and not approval_granted:
        timeline_rel = str(args.get("narration_timeline") or "").strip()
        pending = _pending_narration_sections(sandbox_root, timeline_rel) if timeline_rel else []
        if pending:
            detail = "；".join(
                f"第 {item['section']} 段「{item['text']}」匹配度 {item['score']:.2f}"
                + (f"（建议 {item['suggestedMs'] / 1000:.2f} 秒）" if item.get("suggestedMs") else "")
                for item in pending[:4]
            )
            more = f"，另有 {len(pending) - 4} 段" if len(pending) > 4 else ""
            return {
                "title": f"申请确认语音切点（{len(pending)} 段待核对）",
                "reason": f"本地 Whisper 对这些段落的原稿开口匹配度偏低：{detail}{more}。"
                          "切点位置需负责人确认后才能出片。",
                "scope": f"workspaces/{workspace_dir}/outputs/{folder_name} 的语音时间轴",
                "outsideSandbox": False,
                "proposedAction": "批准后按当前时间轴继续渲染，不再重复申请；"
                                  "如需调整时间，请在审批意见中写明段落与毫秒值。",
            }

    if name == "export_word_docx":
        raw_name = args.get("filename") or args.get("relative_path") or args.get("path") or ""
        try:
            clean_rel, abs_path = _resolve_docx_target(sandbox_root, raw_name)
        except ValueError as exc:
            return {
                "title": f"申请沙盒外 Word 导出路径（{str(raw_name)[:48]}）",
                "reason": str(exc) + "（触碰项目沙盒红线，必须经负责人审批）",
                "scope": str(raw_name)[:80] or "沙盒外路径",
                "outsideSandbox": True,
                "proposedAction": "请负责人确认是否确有必要操作沙盒外路径；建议将 Word 导出限定在当前任务产出目录内。",
            }

        source_md = str(args.get("source_md") or args.get("source_path") or "").strip()
        if source_md:
            try:
                resolve_sandbox_path(sandbox_root, source_md)
            except ValueError as exc:
                return {
                    "title": f"申请读取沙盒外 Markdown 源文件（{source_md[:48]}）",
                    "reason": str(exc) + "（触碰项目沙盒红线，必须经负责人审批）",
                    "scope": source_md[:80],
                    "outsideSandbox": True,
                    "proposedAction": "请负责人确认是否允许读取沙盒外文件；建议仅引用当前任务产出目录内的文稿。",
                }

        if (
            permission_level == "ask_important"
            and not approval_granted
            and os.path.isfile(abs_path)
        ):
            return {
                "title": f"申请覆盖已有 Word 文档（{clean_rel}）",
                "reason": "目标 Word 文档已存在，覆盖已有成果属于重要变更动作（与任务紧急度无关），按「仅重要事项申请」规则需负责人确认。",
                "scope": f"workspaces/{workspace_dir}/outputs/{folder_name}/{clean_rel}",
                "outsideSandbox": False,
                "proposedAction": f"批准后将用最新正文覆盖 {clean_rel} 并继续完成后续步骤。",
            }

    if name == "render_remotion_video":
        raw_name = args.get("filename") or args.get("relative_path") or args.get("path") or ""
        try:
            clean_rel, abs_path = _resolve_mp4_target(sandbox_root, raw_name)
        except ValueError as exc:
            return {
                "title": f"申请沙盒外视频输出路径（{str(raw_name)[:48]}）",
                "reason": str(exc) + "（触碰项目沙盒红线，必须经负责人审批）",
                "scope": str(raw_name)[:80] or "沙盒外路径",
                "outsideSandbox": True,
                "proposedAction": "请负责人确认是否确有必要操作沙盒外路径；建议将视频输出限定在当前任务产出目录内。",
            }

        scene_file = str(args.get("scene_file") or "").strip()
        if scene_file:
            try:
                resolve_sandbox_path(sandbox_root, scene_file)
            except ValueError as exc:
                return {
                    "title": f"申请读取沙盒外动效源码（{scene_file[:48]}）",
                    "reason": str(exc) + "（触碰项目沙盒红线，必须经负责人审批）",
                    "scope": scene_file[:80],
                    "outsideSandbox": True,
                    "proposedAction": "请负责人确认是否允许读取沙盒外文件；建议仅引用当前任务产出目录内的 TSX 代码。",
                }

        scene_tsx = str(args.get("scene_tsx") or args.get("code") or "").strip()
        if scene_tsx:
            safe, reason = _scan_remotion_tsx_safety(scene_tsx)
            if not safe:
                return {
                    "title": f"申请含系统调用的动效组件渲染（{clean_rel}）",
                    "reason": f"{reason}（触碰安全红线，禁止未经审批执行）",
                    "scope": clean_rel,
                    "outsideSandbox": True,
                    "proposedAction": "请负责人审查风险；建议驳回并改为纯 React/Remotion 视觉组件。",
                }

        if (
            permission_level == "ask_important"
            and not approval_granted
            and os.path.isfile(abs_path)
        ):
            return {
                "title": f"申请覆盖已有视频文件（{clean_rel}）",
                "reason": "目标 MP4 视频已存在，覆盖已有成果属于重要变更动作（与任务紧急度无关），按「仅重要事项申请」规则需负责人确认。",
                "scope": f"workspaces/{workspace_dir}/outputs/{folder_name}/{clean_rel}",
                "outsideSandbox": False,
                "proposedAction": f"批准后将重新渲染覆盖 {clean_rel} 并继续完成后续步骤。",
            }

    if name == "generate_images":
        return check_image_generation_approval(
            args,
            sandbox_root,
            workspace_dir,
            folder_name,
            approval_granted,
        )

    if name == "run_python":
        code = str(args.get("code") or "")
        script_name = str(args.get("script_name") or f"{PROCESS_DIR}/code/run_script.py").strip()
        safe, reason = scan_python_code_safety(code, script_rel=script_name)
        if not safe:
            return {
                "title": f"申请高危/沙盒外脚本执行权限（{script_name}）",
                "reason": f"{reason}（触碰安全红线，禁止未经审批执行）",
                "scope": f"脚本 {script_name}（涉及系统/沙盒外操作）",
                "outsideSandbox": True,
                "proposedAction": "请负责人审查风险；建议驳回或要求改为纯沙盒内安全脚本。",
            }

        if permission_level == "ask_important" and not approval_granted:
            code_preview = " ".join(code.strip().splitlines()[:4])[:140]
            return {
                "title": f"申请运行本地 Python 脚本（{script_name}）",
                "reason": "该员工权限为「仅重要事项申请」，运行本地代码属于重要执行动作（与任务紧急度无关），需负责人确认后执行。",
                "scope": f"workspaces/{workspace_dir}/outputs/{folder_name}/{script_name}",
                "outsideSandbox": False,
                "proposedAction": f"批准后将在任务沙盒内运行 {script_name}（预览：{code_preview}）并继续完成产出。",
            }

    return None


def _normalize_publish_task_item(raw):
    if not isinstance(raw, dict):
        return None
    title = str(raw.get("title") or "").strip()
    if not title:
        return None
    pri_raw = str(raw.get("priority") or "normal").strip().lower()
    if pri_raw in ("urgent", "紧急"):
        priority = "urgent"
    elif pri_raw in ("high", "important", "重要"):
        priority = "high"
    else:
        priority = "normal"
    return {
        "title": title[:120],
        "note": str(raw.get("note") or raw.get("description") or "").strip()[:2000],
        "priority": priority,
        "assigneeName": str(raw.get("assigneeName") or raw.get("assignee_name") or raw.get("assignee") or "").strip()[:60],
        "categoryName": str(raw.get("categoryName") or raw.get("category_name") or raw.get("category") or "").strip()[:60],
        "sourceFile": str(raw.get("sourceFile") or raw.get("source_file") or "").strip()[:180],
    }


def parse_publish_tasks_blocks(text):
    """提取模型回复中的 ```publish_tasks ... ``` 块并返回 (清理后的正文, 标准化任务提案列表)。"""
    raw_text = str(text or "")
    items = []
    for match in PUBLISH_TASKS_BLOCK.finditer(raw_text):
        body = (match.group(1) or "").strip()
        if not body:
            continue
        try:
            parsed = json.loads(body)
        except Exception:
            continue
        candidates = []
        if isinstance(parsed, list):
            candidates = parsed
        elif isinstance(parsed, dict):
            if isinstance(parsed.get("tasks"), list):
                candidates = parsed["tasks"]
            else:
                candidates = [parsed]
        for cand in candidates:
            norm = _normalize_publish_task_item(cand)
            if norm:
                items.append(norm)
    cleaned = PUBLISH_TASKS_BLOCK.sub("", raw_text).strip()
    return cleaned, items


def merge_publish_task_proposals(staged_list, block_list):
    merged = []
    seen = set()
    for item in (staged_list or []) + (block_list or []):
        norm = _normalize_publish_task_item(item)
        if not norm:
            continue
        key = (norm["title"].lower(), norm["assigneeName"].lower())
        if key in seen:
            continue
        seen.add(key)
        merged.append(norm)
    return merged[:15]


def _is_self_assignee(norm_task, current_member):
    if not isinstance(norm_task, dict) or not isinstance(current_member, dict):
        return False
    cur_id = str(current_member.get("id") or "").strip()
    cur_name = str(current_member.get("name") or "").strip().lower()
    target_id = str(norm_task.get("assigneeId") or "").strip()
    target_name = str(norm_task.get("assigneeName") or "").strip().lower()
    if cur_id and target_id and target_id == cur_id:
        return True
    if cur_name and target_name and target_name == cur_name:
        return True
    return False


def _build_manager_publish_guide(member, team_members=None, categories=None, supports_tool=True):
    """为主管构造发布方式说明与团队名单。"""
    if not isinstance(member, dict) or member.get("rank") != "manager":
        return ""

    auto_execute = member.get("publishPermission") == "auto_execute"
    perm_desc = "自动执行：子任务进入进行中并启动" if auto_execute else "自动建卡：子任务进入待做事项"
    approval_desc = "自动审批，AI 主管可评议子任务问题" if member.get("managerApprovalPermission") == "auto_approve" else "人类审批，由负责人处理"

    lines = [
        "",
        "【主管职级专属权限：发布必做子任务】",
        "你的职级为「主管」，当当前任务需要拆解后续子任务、或指派给团队其他专员/成员执行时，你可以在工作台发布子任务（系统会自动标记发布人为你并打上 AI 发布标记）。",
        f"- 当前发布方式：{perm_desc}。审批方式：{approval_desc}。",
    ]
    if supports_tool:
        lines.append(
            "- 发布方式：优先直接调用 `publish_todo_task(title, note, priority, assignee_name, category_name)` 工具逐条发布；"
            "若当前模型不支持工具调用，也可在回复末尾输出一个 ```publish_tasks JSON 数组代码块。"
        )
    else:
        lines.append(
            "- 发布方式：在回复末尾输出一个 ```publish_tasks 代码块，内含 JSON 数组，例如：\n"
            "```publish_tasks\n"
            '[{"title": "子任务标题", "note": "详细执行要求与交付标准", "priority": "normal", "assigneeName": "成员姓名", "categoryName": "任务类别"}]\n'
            "```"
        )
    lines.append(
        "- 注意：只要建成了子任务卡，就会作为本主任务的【必做交付项】（主任务须等全部子任务交付后才算完成）；"
        "若只是给负责人的可选下一步建议请写在报告正文里，不要建子任务卡。"
        "若子任务需要读取你刚生成的某个文件（如口播稿 `配音纯享版_口播正文.txt`），务必在 `source_file` 字段填写该文件名。"
    )
    lines.append(
        "- 层级铁律：工作台仅保留「主任务（M）→ 子任务（S）」两级结构，**禁止将子任务指派给自己**；"
        "若指派给其他主管，对方只能直接完成该 S 级子任务，不可再向下转派三级子任务。"
    )

    cur_id = str(member.get("id") or "").strip()
    cur_name = str(member.get("name") or "").strip().lower()
    if isinstance(team_members, list) and team_members:
        roster = []
        for m in team_members[:24]:
            if not isinstance(m, dict) or not m.get("name"):
                continue
            m_id = str(m.get("id") or "").strip()
            m_name = str(m.get("name") or "").strip().lower()
            if (cur_id and m_id and m_id == cur_id) or (cur_name and m_name == cur_name):
                continue
            r_label = "主管" if m.get("rank") == "manager" else "专员"
            t_label = "AI" if m.get("type") == "ai" else "人类"
            bio = str(m.get("bio") or "").strip()[:50]
            roster.append(f"  - {m['name']}（{t_label} · {r_label}" + (f" · 专长：{bio}" if bio else "") + "）")
        if roster:
            lines.append("- 当前可指派团队成员名单（已排除你自己）：")
            lines.extend(roster)

    if isinstance(categories, list) and categories:
        cat_names = [str(c.get("name") or "").strip() for c in categories if isinstance(c, dict) and c.get("name")]
        if cat_names:
            lines.append("- 可选任务类别：" + "、".join(cat_names[:15]))

    return "\n".join(lines) + "\n"
