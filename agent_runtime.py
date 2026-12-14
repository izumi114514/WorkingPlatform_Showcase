#!/usr/bin/env python3
"""
工作台 AI 员工 Agent 工具调用运行时（零第三方依赖）

为 AI 员工提供受项目沙盒严格约束的三大动手工具：
1. 联网搜索与抓取网页/接口数据（web_search / fetch_url）
2. 专属产出目录内文件读写与列目录（write_file / read_file / list_files）
3. 沙盒内运行 Python 脚本（run_python）

支持 DeepSeek（OpenAI 兼容 tools）与 Google Gemini（functionDeclarations）双协议多轮工具循环。
"""

import base64
import hashlib
import datetime
import html
import io
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import wave
import xml.etree.ElementTree as ET
import zipfile
from contextlib import contextmanager
from pathlib import Path

from report_docx import write_report_docx
from task_inputs import (InputReferenceError, delivery_file_groups, describe_inputs,
                         prepare_task_inputs, read_mounted_inputs)
from whisper_runtime import (
    AUDIO_FORMATS,
    audio_hash,
    build_alignment,
    captions_from_alignment,
    refine_sections,
    sections_from_alignment,
    subtitles_srt,
    transcribe_audio,
)
import piper_tts
import dashscope_tts
import narration_workflow

from agent.execution import (  # noqa: F401  执行控制
    PROJECT_ROOT_DIR,
    PORTABLE_NODE_DIR,
    REMOTION_STUDIO_DIR,
    BEIJING_TZ,
    INFO_RESEARCH_CATEGORY_ID,
    INFO_RESEARCH_CATEGORY_NAME,
    beijing_now,
    beijing_time_context,
    is_info_research_category,
    format_info_research_time_guide,
    format_beijing_time_guide,
    _execution,
    AgentCancelled,
    set_execution_cancel_event,
    trigger_execution_cancel,
    register_cancel_closer,
    unregister_cancel_closer,
    run_cancellable_call,
    check_execution_cancelled,
    _execution_sleep,
    _execution_lock,
    _stop_execution_process,
    _run_execution_process,
)
from agent.sandbox import (  # noqa: F401  沙盒安全
    REPORT_CHECKPOINT,
    REPORT_DRAFT,
    REPORT_DOCX,
    SHOWCASE_DIR,
    PROCESS_DIR,
    SHOWCASE_EXTS,
    resolve_sandbox_path,
    is_safe_public_url,
    scan_python_code_safety,
    list_sandbox_files,
    _sanitize_image_stem,
    _extract_docx_text,
)
from agent.net import (  # noqa: F401  网络请求
    HTTP_TIMEOUT,
    MODEL_TIMEOUT,
    WANX_DOWNLOAD_TIMEOUT,
    USER_AGENT,
    _http_get_text,
    _html_to_text,
    _post_json,
    _normalize_dashscope_origin,
    _normalize_dashscope_openai_base,
    _http_get_json_with_headers,
    _download_binary_file,
)
from agent.delivery import (  # noqa: F401  交付校验
    TOOL_MARKUP,
    SIGNAL_BLOCK,
    delivery_error,
    parse_delivery_reply,
    _requests_remotion,
    _required_video_groups,
    _WORD_TOKEN,
    requires_word_file,
    text_delivery_problem,
    showcase_file_problem,
    IMAGE_EXTS,
    VIDEO_EXTS,
    AUDIO_EXTS,
    OFFICE_PARTS,
    _IMAGE_SIGNATURES,
    image_file_problem,
    _ffprobe_executable,
    media_file_problem,
    _CN_DIGITS,
    _MAKE_VERB,
    _COUNT_RULES,
    _FORMAT_RULES,
    required_file_counts,
    required_file_formats,
    delivery_contract,
    media_duration,
    contract_problems,
    WEB_RESEARCH_TOOLS,
    retain_unfinished_file,
    organize_task_deliverables,
)
from agent.channel_image import (  # noqa: F401  生产渠道 · 图片
    _mime_to_image_ext,
    _load_rework_reference_images,
    _run_gemini_image_generation,
    _run_aliyun_image_generation,
    _run_fal_image_generation,
)
from agent.channel_tts import (  # noqa: F401  生产渠道 · 配音
    TTS_CHUNK_MAX_CHARS,
    TTS_MAX_TOTAL_CHARS,
    TTS_CHUNK_TIMEOUT,
    TTS_SINGLE_TIMEOUT,
    TTS_CHUNK_MAX_ATTEMPTS,
    TTS_SEGMENT_PAUSE_SEC,
    _strip_markdown_for_speech,
    _write_pcm_to_wav,
    _format_audio_duration,
    _TTS_STYLE_PREFIX_RE,
    _split_tts_style_and_body,
    _split_long_paragraph_for_tts,
    _split_text_for_tts,
    _extract_tts_audio_parts,
    _resolve_tts_scripts_from_source,
    _resolve_tts_script_from_source,
    _TTS_OP_SENTENCE_RE,
    _sanitize_tts_style_prompt,
    _merge_wav_files,
    _run_cloud_tts_generation,
    _run_local_tts_generation,
    _run_gemini_tts_generation,
)
from agent.channel_wanx import (  # noqa: F401  生产渠道 · 视频
    WANX_POLL_INTERVAL,
    WANX_MAX_WAIT_SECONDS,
    _video_size_to_resolution,
    _find_first_reference_image_data_uri,
    _run_single_wanx_video_item,
    _run_aliyun_wanx_video_generation,
)
from agent.channel_agy import (  # noqa: F401  生产渠道 · Antigravity CLI
    AGY_CLI_TIMEOUT,
    strip_agy_model_prefix,
    resolve_agy_cli_binary,
    _extract_last_json_object,
    _run_agy_subprocess,
    list_agy_cli_models,
    fetch_agy_cli_usage,
    test_agy_cli_connection,
    review_with_agy_cli,
    _run_agy_cli_task,
)
from agent.tools_basic import (  # noqa: F401  通用工具
    tool_web_search,
    tool_fetch_url,
    tool_write_file,
    tool_read_file,
    tool_list_files,
    _resolve_docx_target,
    tool_export_word_docx,
    tool_run_python,
)
from agent.tools_fonts import (  # noqa: F401  项目内置字体库
    FONTS_DIR,
    FONT_EXTS,
    list_project_fonts,
    tool_get_project_fonts,
)
from agent.tools_video import (  # noqa: F401  视频模板工具
    REMOTION_RENDER_TIMEOUT,
    REMOTION_RENDER_LOCK,
    _resolve_mp4_target,
    _resolve_node_executable,
    _resolve_ffmpeg_executables,
    _resolve_remotion_audio,
    _scan_remotion_tsx_safety,
    _briefing_motion,
    REMOTION_TEMPLATES,
    BRIEFING_COMPOSITIONS,
    BRIEFING_MOODS,
    BRIEFING_LAYOUTS,
    BRIEFING_SKILL_PATH,
    BRIEFING2_SKILL_PATH,
    _briefing_chart_problem,
    _validate_briefing_props,
    load_briefing_skill,
    load_briefing2_skill,
    tool_render_remotion_video,
    BRIEFING_PREVIEW_EXAMPLE,
    BRIEFING_PREVIEW_STORIES,
    BRIEFING_PREVIEW_STORY_SEC,
    BRIEFING_PREVIEW_KEEP,
    BRIEFING_MOTION_KEYS,
    BRIEFING_TYPE_KEYS,
    PLAYBACK_SPEED_KEY,
    DEFAULT_PLAYBACK_SPEED,
    _briefing_preview_lock,
    clean_playback_speed,
    resolve_render_speed,
    _build_atempo_filter,
    _apply_video_speed,
    clean_briefing_settings,
    clean_briefing_motion,
    clean_briefing_typography,
    render_briefing_preview,
)
from agent.tools_library import (  # noqa: F401  往期查重
    PROJECTS_KEY as LIBRARY_PROJECTS_KEY,
    _library_check,
    library_check_guide,
    resolve_library_check,
    tool_check_library_duplicates,
)
from agent.tools_image import (  # noqa: F401  生图工具
    MAX_IMAGES_PER_TASK_DEFAULT,
    _image_tools,
    _previous_generated_images,
    clean_image_gen_settings,
    resolve_image_model_chain,
    tool_generate_images,
)
from agent.tools_narration import (  # noqa: F401  口播配套工具
    _measure_wav_duration,
    tool_transcribe_narration,
    _read_narration_frames,
    tool_synthesize_speech,
    _narration_tools,
    choose_narration_voice,
    _previous_narration_clips,
    tool_synthesize_narration_segments,
    tool_build_narration_timeline,
    NARRATION_PAUSE_KEY,
    NARRATION_PAUSE_DEFAULT_MS,
    _narration_pause_ms,
    _pending_narration_sections,
)
from agent.approval import (  # noqa: F401  审批与发布
    PUBLISH_TASKS_BLOCK,
    check_tool_approval_needed,
    _normalize_publish_task_item,
    parse_publish_tasks_blocks,
    merge_publish_task_proposals,
    _is_self_assignee,
    _build_manager_publish_guide,
)
from agent.tool_registry import (  # noqa: F401  工具总表
    execute_tool,
    summarize_tool_args,
    summarize_tool_result,
    TOOL_SPECS,
    MANAGER_PUBLISH_TOOL_SPEC,
    OPENAI_TOOLS,
    OPENAI_MANAGER_TOOLS,
    TOOL_CATALOG_META,
    get_callable_tools_catalog,
    _to_gemini_schema,
    GEMINI_TOOLS,
    GEMINI_MANAGER_TOOLS,
)
from agent.quality_check import previous_version_text, run_quality_check  # noqa: F401  AI 质检
from agent.model_loop import (  # noqa: F401  模型对话循环
    MAX_AGENT_STEPS,
    DELIVERY_TOOL_ROUNDS,
    MAX_ROUND_EXTENSION,
    ROUND_EXTENSION_BLOCK,
    WORD_RESEARCH_ROUNDS,
    WORD_RESEARCH_CALLS,
    WORD_EVIDENCE_TTL,
    RESEARCH_TOOLS,
    RESEARCH_INSTRUCTION,
    DELIVERY_REMINDER,
    FINAL_REPLY_REMINDER,
    _model_reply_error,
    _round_limit_reply,
    _budget_reminder,
    _pending_openai_calls,
    _record_round_request,
    _tool_step_extras,
    _record_research_evidence,
    TOOLS_UNSUPPORTED_TOOL,
    TOOLS_UNSUPPORTED_SUMMARY,
    _note_tools_unsupported,
    REASONING_UNSUPPORTED_TOOL,
    REASONING_UNSUPPORTED_SUMMARY,
    _reasoning_effort,
    _reasoning_fields,
    _post_model,
    _run_deepseek_loop,
    _run_gemini_loop,
    _report_input,
    load_report_checkpoint,
    _save_report_checkpoint,
    _request_report_body,
    _report_body_problem,
    _run_word_report,
)


def run_agent_task(
    provider,
    api_key,
    base_url,
    model,
    system_instruction,
    user_prompt,
    sandbox_root,
    workspace_dir,
    folder_name,
    member,
    task,
    permission_level="ask_important",
    approval_granted=False,
    on_progress=None,
    resume_report=None,
    retry_note="",
    is_image_model=False,
    model_mode="",
    tts_voice="Kore",
    tts_script="",
    tts_style="",
    tts_output_mode="separate",
    video_prompt="",
    video_prompt_items=None,
    video_size="1280*720",
    video_duration=5,
    source_output_dir="",
    source_file="",
    member_outputs_dir="",
    previous_folder_name="",
    round_number=0,
    step_number=0,
    team_members=None,
    categories=None,
    input_workspaces_root="",
    input_resume_folder="",
    allow_round_approval=False,
    round_checkpoint=None,
    round_approval_note="",
    native_base_url="",
    narration_credentials=None,
    narration_voices=None,
    image_enabled_models=None,
    image_gen_settings=None,
    briefing_motion=None,
    reasoning_effort="",
    library_check=None,
):
    os.makedirs(os.path.join(sandbox_root, SHOWCASE_DIR), exist_ok=True)
    os.makedirs(os.path.join(sandbox_root, PROCESS_DIR), exist_ok=True)

    is_manager = isinstance(member, dict) and member.get("rank") == "manager"
    is_subtask = isinstance(task, dict) and (
        str(task.get("taskLevel") or "").strip().lower() == "sub"
        or bool(str(task.get("parentTaskId") or "").strip())
    )
    # 仅保留 M（主任务）→ S（子任务）两级：子任务禁止继续拆分或转派三级子任务
    can_publish_subtasks = is_manager and not is_subtask and not task.get("isGroup")
    staged_publish_tasks = []
    round_request = {} if allow_round_approval and not round_checkpoint else None
    if round_checkpoint:
        staged_publish_tasks.extend(round_checkpoint["stagedPublishTasks"])
        approval_granted = round_checkpoint["approvalGranted"]

    time_ctx = beijing_time_context()
    now_str = time_ctx["nowStr"]
    tool_guide = (
        f"\n\n【已挂载真实动手工具（当前北京时间：{now_str} UTC+8，今日 {time_ctx['today']}）】\n"
        f"你现在拥有真实执行工具，当前根目录为 `workspaces/{workspace_dir}/outputs/{folder_name}/`，目录严格分为两层：\n"
        f"- `{SHOWCASE_DIR}/`（给人类直接看的最终交付区）：把文字简报 `.md`、Word 文档 `.docx`、动效视频 `.mp4`、交互式图表 `.html`、图片 `.png`/`.svg` 等成品直接放在这里。\n"
        f"- `{PROCESS_DIR}/`（工程过程留档区）：把抓取脚本 `过程资料/code/*.py`、原始中间数据 `过程资料/data/*.json` / `*.csv` 放在这里，保持「结果展示」干净清爽。\n"
        "工具使用与审批原则：\n"
        "1. `web_search` / `fetch_url`：需要实时行情、最新资讯或外部数据时，必须先调用工具联网查询，禁止编造假数据或只给占位数据。\n"
        f"2. `write_file` / `read_file` / `list_files`：直接将面向人类的最终成果写入 `{SHOWCASE_DIR}/`，过程数据写入 `{PROCESS_DIR}/`。\n"
        f"3. `export_word_docx`：内置零依赖 Word 导出工具，可直接将 Markdown 正文导出为规范 `.docx` 落盘到 `{SHOWCASE_DIR}/`（无需 `run_python`，新建文档自动放行）。要求多份 Word 时请按各自文件名分别调用；正文超长时也可先 `write_file` 存到 `{PROCESS_DIR}/` 再传 `source_md` 导出。\n"
        f"4. `render_remotion_video`：内置 Remotion 动效视频渲染工具，支持 **模板模式**（`mode='template'`, `template='NewsFlash'`、`'NewsBriefing'` 或 `'NewsBriefing2'`, 传结构化 `props` JSON）与 **自由模式**（`mode='freeform'`, 传自定义 React/Remotion `scene_tsx` 或 `scene_file`）两种方式切换，并可通过 `audio_file` 挂载配音 `.wav`（传 `'auto'` 或引用产出中的文件名），渲染成品 `.mp4` 自动落盘至 `{SHOWCASE_DIR}/`。\n"
        "   如任务要求播音与画面同步，先用 `transcribe_narration` 识别指定音轨并传入同组 `script_file`，再把返回的 `timelinePath` 传给 NewsFlash 的 `narration_timeline`。有待核对切点时，说明对应段落并按报错流程交给负责人确认。\n"
        f"   配音可优先调用本地离线工具 `synthesize_speech`（Piper，不联网、不消耗云端额度），输出 `.wav` 到 `{SHOWCASE_DIR}/`；需要特定音色或情绪时再用 TTS 模型。\n"
        f"   配图工具 `generate_images`（阿里云百炼，默认 `qwen-image-3.0`）：**仅当任务明确要求生成图片/配图/封面时调用**，普通调研/写作任务禁止主动生图；单任务默认上限 {MAX_IMAGES_PER_TASK_DEFAULT} 张，超出会自动暂停提交审批。\n"
        "5. `run_python`：可在沙盒内运行 Python 3 脚本拉取公开数据接口、清洗数据或生成图表；若权限为「仅重要事项申请」，执行脚本或覆盖已有文件会自动暂停由负责人审批。\n"
        "6. 若遇到需要人类拍板的重要业务决策（如方案路线二选一、涉及预算/成本、对外发布口径、删除/覆盖重要成果或需求关键歧义），请先梳理选项利弊并在回复末尾输出 ```approval_request JSON 块向负责人申请审批。\n"
        "7. 若所有合理方案尝试后依然无法解决核心卡点（如无法拿到真实数据、缺少必要外部凭据或输入矛盾），严禁虚构结果，务必在最终回复末尾输出 ```error_report JSON 块触发报错，明确告知人类负责人如何修改或介入。\n"
        f"8. 最终交付须优先严格遵守任务正文指定的数量、文件名、字体、排版结构与说明位置；若任务未指定结构，报告类内容建议先写结论，再写关键证据、来源和不确定性。把脚本、抓取轨迹和排查过程留在 `{PROCESS_DIR}/`。"
        f"文字任务可以直接交付正文，要求文件时必须在 `{SHOWCASE_DIR}/` 实际生成并检查文件后再报告完成。"
        f"交付格式一律以任务正文为准：要求 Word / Excel / PPT / PDF 等文件时，必须调用对应工具真实产出，**不得用 Markdown 或纯文本代替**；"
        f"正文写了几份、叫什么名字、用什么字体、说明放在哪里，都要逐条照做，做不到就按报错流程说明，不要自行降级。"
        "不要把工具调用标记、生成脚本或待执行计划写进报告或最终回复。\n"
        f"9. 最终回复的写法：若本次已在 `{SHOWCASE_DIR}/` 交付成品文件，最终回复只写一份简短的执行汇报（做了什么、交付了哪些文件、需要负责人留意的问题），"
        "不要把文件里的正文再完整贴一遍，成品以文件为准；若本次不交文件、直接用文字交付，最终回复就是交付正文本身，照常完整写出。"
        "需要申请审批或报错时，仍按第 6、7 条在回复末尾输出对应 JSON 块。"
    )
    word_tool_guide = ""
    if requires_word_file(task):
        word_tool_guide = (
            "\n\n【Word 文档交付指引】\n"
            f"- 本任务要求交付 Word（.docx）文档：请直接调用 `export_word_docx` 工具导出至 `{SHOWCASE_DIR}/`，不要使用 `run_python` 拼装 docx。\n"
            "- 若任务要求输出多份 Word（如两份不同主题文档），请分别调用 `export_word_docx` 多次，并严格按任务要求设置各自的 `filename`、`title` 与 `font_cn`（中文字体，默认微软雅黑）。\n"
            "- 严格遵守任务正文规定的结构、字数与说明文字位置（例如要求将说明挪至文末时，不要在文首强加多余说明或无关板块）。\n"
            "- 请合理控制联网检索步数，为最后调用 `export_word_docx` 预留充足工具轮次；所有 `.docx` 导出成功后，再给出简洁中文交付汇报。\n"
        )
    subtask_no_delegate_guide = (
        "\n\n【任务层级约束（仅保留 M/S 两级）】\n"
        "当前任务为已拆分的子任务（S 级）。工作台严格限制为「主任务（M）→ 子任务（S）」两级结构，"
        "严禁继续转派或创建三级子任务，也不要输出 ```publish_tasks 代码块；请由你本人直接执行并交付本子任务的最终成果。\n"
    )
    if can_publish_subtasks:
        manager_tool_guide = _build_manager_publish_guide(
            member, team_members=team_members, categories=categories, supports_tool=True
        )
        manager_cli_guide = _build_manager_publish_guide(
            member, team_members=team_members, categories=categories, supports_tool=False
        )
    elif is_manager and is_subtask:
        manager_tool_guide = subtask_no_delegate_guide
        manager_cli_guide = subtask_no_delegate_guide
    else:
        manager_tool_guide = ""
        manager_cli_guide = ""
    narration_guard = ""
    if re.search(r"口播稿|配音稿|播报稿|朗读稿|解说词|口播文案", f"{task.get('title', '')}\n{task.get('note', '')}"):
        narration_guard = (
            "\n\n【口播稿 / 配音稿交付规范（重要）】\n"
            "- 交付文件必须是**可以直接拿去朗读的纯正文**：只有要念出口的文字，按自然段书写，段落之间空一行。\n"
            "- **不要**写标题、日期、条数、字数、预计时长等元信息；**不要**「（约 45 秒）」这类括号备注；"
            "**不要**「开场 / 结尾 / 导语」这类分节标记；**不要**夹带制作说明、播报提示或写作过程。\n"
            "- 数字、单位、英文缩写按口播习惯写清楚（例如「50.9%」写成「50.9%」即可，避免表格与符号堆砌）；"
            "若用中文数字书写，其中的「零」**必须**写汉字「零」（例如「二零二七年」「零点五」），**严禁**使用符号「〇」。\n"
            "- 需要给制作方看的说明（分镜建议、时长、配音风格）另存为 `<同名>_制作说明.md`，绝不混进正文文件。\n"
        )
    remotion_guard = ""
    remotion_mode = str((task or {}).get("remotionMode") or "").strip().lower()
    if remotion_mode == "freeform":
        remotion_guard = (
            "\n\n【动效视频交付规范（自由模式，硬约束）】\n"
            "- 本任务为「动效视频」类别的**自由模式**：必须由你完全自行编写 React/Remotion 组件 TSX。\n"
            "- 调用 `render_remotion_video` 时必须传 `mode='freeform'`，通过 `scene_tsx`（或先 `write_file` 写 `.tsx` 再传 `scene_file`）交付源码。\n"
            "- **严禁**套用 NewsFlash 模板、传 `template` 或 `props` 走模板模式；交付校验发现自由模式走了模板会直接判为不合格。\n"
        )
    elif remotion_mode == "template":
        remotion_guard = (
            "\n\n【动效视频交付规范（模板模式）】\n"
            "- 本任务为「动效视频」类别的**模板模式**：调用 `render_remotion_video` 时使用 `mode='template'`、`template='NewsFlash'`，传入结构化 `props` JSON 出片。\n"
        )
    elif remotion_mode == "briefing":
        remotion_guard = (
            "\n\n【动效视频交付规范（新闻简报模板）】\n"
            "- 本任务为「动效视频」类别的**新闻简报模板**：调用 `render_remotion_video` 时使用 `mode='template'`、`template='NewsBriefing'`，"
            "按下面的 Skill 填 `props` JSON 出片；不要自己写 TSX，也不要改用 NewsFlash。\n"
            "- 工具返回「新闻简报参数需要修改」时，按列出的每一条改好 props 后重新调用。\n\n"
            + load_briefing_skill()
        )
    elif remotion_mode == "briefing2":
        remotion_guard = (
            "\n\n【动效视频交付规范（新闻简讯2.0模板）】\n"
            "- 本任务为「动效视频」类别的**新闻简讯2.0模板**：调用 `render_remotion_video` 时使用 `mode='template'`、`template='NewsBriefing2'`，"
            "按下面的 Skill 填 `props` JSON 出片；不要自己写 TSX，也不要改用 NewsFlash 或旧版 NewsBriefing。\n"
            "- 工具返回「新闻简报参数需要修改」时，按列出的每一条改好 props 后重新调用。\n\n"
            + load_briefing2_skill()
        )
    info_research_guard = ""
    if is_info_research_category(task, categories):
        info_research_guard = "\n\n" + format_info_research_time_guide(time_ctx["now"]) + "\n"
    full_system = (
        (system_instruction or "")
        + tool_guide
        + info_research_guard
        + word_tool_guide
        + narration_guard
        + remotion_guard
        + library_check_guide(library_check)
        + manager_tool_guide
    )
    if round_checkpoint:
        full_system = round_checkpoint["instruction"] + (
            f"\n\n负责人已批准追加 {round_checkpoint['extraRounds']} 轮工具执行。"
            f"请使用已生成的文件，直接完成以下剩余工作：{round_checkpoint['remaining']}"
        )
        if round_approval_note:
            full_system += f"\n负责人附言：{round_approval_note}"
    effective_user_prompt = user_prompt
    if retry_note and retry_note not in (user_prompt or ""):
        effective_user_prompt = f"{user_prompt}\n\n【人工处理与修改指引】{retry_note}"

    latest_steps = []

    def track_progress(stage, steps):
        latest_steps[:] = steps
        if on_progress:
            on_progress(stage, steps)

    effective_mode = str(model_mode or (member or {}).get("modelMode") or ("image" if is_image_model else "text")).strip().lower()
    if effective_mode not in ("text", "image", "tts", "local_tts", "cloud_tts", "video"):
        effective_mode = "image" if is_image_model else "text"
    # 防呆兜底：阿里云百炼万相视频模型（wan*-t2v / i2v / kf2v / r2v 等）不支持 chat/completions，自动走万相视频通道
    if provider == "aliyun" and effective_mode == "text" and re.match(
        r"^wanx?[\d._-]*.*(?:t2v|i2v|kf2v|r2v|video)", str(model or "").strip(), re.I
    ):
        effective_mode = "video"

    # OpenAI 与 DeepSeek、通义一样走 chat/completions；其余（Gemini）走 generateContent
    is_openai_compat = provider in ("deepseek", "aliyun", "openai")
    effective_base_url = _normalize_dashscope_openai_base(base_url) if (provider == "aliyun" and effective_mode == "text") else base_url
    run_loop = _run_deepseek_loop if is_openai_compat else _run_gemini_loop
    resolved_inputs = []
    required_video_groups = set()
    input_error = False
    try:
        if task.get("inputs"):
            track_progress("正在准备本轮引用文件…", [])
            resolved_inputs = (read_mounted_inputs(sandbox_root) if round_checkpoint else
                               prepare_task_inputs(task, member, input_workspaces_root, sandbox_root, input_resume_folder))
            if round_checkpoint and not resolved_inputs:
                raise InputReferenceError("续跑目录中的引用素材清单已缺失。")
            input_prompt = "\n\n" + describe_inputs(resolved_inputs)
            user_prompt = (user_prompt or "") + input_prompt
            effective_user_prompt += input_prompt
            source_output_dir = ""
            required_video_groups = _required_video_groups(task, resolved_inputs)
        if effective_mode == "video":
            if provider != "aliyun":
                final_text, tool_steps, tool_approval_req, loop_error = (
                    "",
                    [],
                    None,
                    "当前所用模型不是阿里云百炼万相视频模型，暂不支持原生视频生成。请在「配置模型 → 阿里云百炼」配置 API Key 并在人员档案切换为万相模型（如 wan2.6-t2v / wan2.6-i2v）。",
                )
            else:
                final_text, tool_steps, tool_approval_req, loop_error = _run_aliyun_wanx_video_generation(
                    api_key=api_key,
                    base_url=native_base_url or base_url,
                    model=model,
                    user_prompt=user_prompt,
                    sandbox_root=sandbox_root,
                    task=task,
                    member=member,
                    on_progress=track_progress,
                    video_prompt=video_prompt,
                    video_prompt_items=video_prompt_items,
                    video_size=video_size or (member or {}).get("videoSize") or "1280*720",
                    video_duration=video_duration or (member or {}).get("videoDuration") or 5,
                    source_output_dir=source_output_dir,
                    member_outputs_dir=member_outputs_dir,
                    previous_folder_name=previous_folder_name,
                )
        elif effective_mode == "tts":
            if provider != "gemini":
                final_text, tool_steps, tool_approval_req, loop_error = (
                    "",
                    [],
                    None,
                    "当前所用模型暂不支持当前原生语音合成协议。请在人员档案切换为 Gemini TTS 模型（如 gemini-2.5-flash-preview-tts），或将「模型能力类型」改为「常规工具」。",
                )
            else:
                final_text, tool_steps, tool_approval_req, loop_error = _run_gemini_tts_generation(
                    api_key=api_key,
                    base_url=base_url,
                    model=model,
                    user_prompt=user_prompt,
                    sandbox_root=sandbox_root,
                    task=task,
                    member=member,
                    on_progress=track_progress,
                    tts_script=tts_script,
                    tts_style=tts_style,
                    voice_name=tts_voice or (member or {}).get("ttsVoice") or "Kore",
                    source_output_dir=source_output_dir,
                    source_file=source_file or str((task or {}).get("sourceFile") or ""),
                    tts_output_mode=tts_output_mode or str((task or {}).get("audioOutputMode") or "separate"),
                )
        elif effective_mode == "cloud_tts":
            bound_qwen_voice = str((narration_voices or {}).get("qwen") or "").strip()
            final_text, tool_steps, tool_approval_req, loop_error = _run_cloud_tts_generation(
                sandbox_root=sandbox_root,
                task=task,
                member=member,
                api_key=api_key,
                base_url=native_base_url or base_url,
                model=model,
                voice=bound_qwen_voice,
                on_progress=track_progress,
                tts_script=tts_script,
                user_prompt=user_prompt,
                source_output_dir=source_output_dir,
                source_file=source_file or str((task or {}).get("sourceFile") or ""),
                tts_output_mode=tts_output_mode or str((task or {}).get("audioOutputMode") or "separate"),
            )
        elif effective_mode == "local_tts":
            bound_piper_voice = str((narration_voices or {}).get("piper") or "").strip()
            final_text, tool_steps, tool_approval_req, loop_error = _run_local_tts_generation(
                sandbox_root=sandbox_root,
                task=task,
                member=member,
                on_progress=track_progress,
                tts_script=tts_script,
                user_prompt=user_prompt,
                voice=bound_piper_voice or tts_voice or (member or {}).get("ttsVoice") or piper_tts.DEFAULT_VOICE,
                source_output_dir=source_output_dir,
                source_file=source_file or str((task or {}).get("sourceFile") or ""),
                tts_output_mode=tts_output_mode or str((task or {}).get("audioOutputMode") or "separate"),
            )
        elif effective_mode == "image":
            if provider == "aliyun":
                final_text, tool_steps, tool_approval_req, loop_error = _run_aliyun_image_generation(
                    api_key=api_key,
                    base_url=native_base_url or base_url,
                    model=model,
                    system_instruction=system_instruction,
                    user_prompt=user_prompt,
                    sandbox_root=sandbox_root,
                    task=task,
                    on_progress=track_progress,
                    member_outputs_dir=member_outputs_dir,
                    previous_folder_name=previous_folder_name,
                )
            elif provider == "fal":
                final_text, tool_steps, tool_approval_req, loop_error = _run_fal_image_generation(
                    api_key=api_key,
                    base_url=base_url,
                    model=model,
                    system_instruction=system_instruction,
                    user_prompt=user_prompt,
                    sandbox_root=sandbox_root,
                    task=task,
                    on_progress=track_progress,
                )
            elif provider != "gemini":
                final_text, tool_steps, tool_approval_req, loop_error = (
                    "",
                    [],
                    None,
                    "当前所用模型暂不支持当前原生生图协议。请在人员档案切换为 Gemini（如 Nano Banana）、阿里云百炼或 fal.ai 生图模型，或将「模型能力类型」改为「常规工具」。",
                )
            else:
                img_system = (
                    f"你是工作台中的 AI 视觉/生图员工「{(member or {}).get('name') or '美工'}」（角色：{(member or {}).get('role') or '视觉设计'}）。"
                    "当前已开启原生图像生成模式，请直接根据任务要求生成高质量图像，并可用简洁中文附带一句画面说明。"
                    "严禁输出代码、SVG 或要求安装 Python 图像处理库。"
                )
                if (member or {}).get("bio"):
                    img_system += f"\n你的专长：{member.get('bio')}"
                if (member or {}).get("systemPrompt"):
                    img_system += f"\n角色专属指令：{member.get('systemPrompt')}"
                final_text, tool_steps, tool_approval_req, loop_error = _run_gemini_image_generation(
                    api_key=api_key,
                    base_url=base_url,
                    model=model,
                    system_instruction=img_system,
                    user_prompt=user_prompt,
                    sandbox_root=sandbox_root,
                    task=task,
                    on_progress=track_progress,
                    member_outputs_dir=member_outputs_dir,
                    previous_folder_name=previous_folder_name,
                )
        elif provider == "agy_cli":
            final_text, tool_steps, tool_approval_req, loop_error = _run_agy_cli_task(
                base_url=base_url,
                model=model,
                system_instruction=system_instruction or "",
                user_prompt=effective_user_prompt,
                sandbox_root=sandbox_root,
                workspace_dir=workspace_dir,
                folder_name=folder_name,
                task=task,
                permission_level=permission_level,
                approval_granted=approval_granted,
                on_progress=track_progress,
                manager_publish_guide=manager_cli_guide,
                categories=categories,
            )
        else:
            previous = _previous_narration_clips(task, member, member_outputs_dir, folder_name)
            previous_images = _previous_generated_images(task, member, member_outputs_dir, folder_name)
            narration_task_text = " ".join(str((task or {}).get(key) or "") for key in ("title", "runTitle", "note"))
            stage_progress = lambda stage: track_progress(stage, latest_steps)
            with _narration_tools(narration_credentials, stage_progress, previous,
                                  narration_voices, narration_task_text), \
                    _image_tools(narration_credentials, stage_progress, previous_images,
                                 image_enabled_models, image_gen_settings), \
                    _briefing_motion(briefing_motion), \
                    _library_check(library_check), \
                    _reasoning_effort(provider, reasoning_effort):
                final_text, tool_steps, tool_approval_req, loop_error = run_loop(
                    api_key, effective_base_url, model, full_system, effective_user_prompt, sandbox_root, workspace_dir,
                    folder_name, permission_level, approval_granted, on_progress=track_progress,
                    is_manager=can_publish_subtasks, staged_publish_tasks=staged_publish_tasks,
                    current_member=member, source_output_dir=source_output_dir,
                    round_request=round_request, round_checkpoint=round_checkpoint,
                )
    except (OSError, RuntimeError, ValueError) as exc:
        input_error = isinstance(exc, InputReferenceError)
        final_text, tool_steps, tool_approval_req, loop_error = "", latest_steps, None, str(exc)

    clean_text, signals = parse_delivery_reply(final_text)
    clean_text, block_publish_tasks = parse_publish_tasks_blocks(clean_text)
    raw_publish_proposals = (
        merge_publish_task_proposals(staged_publish_tasks, block_publish_tasks)
        if can_publish_subtasks
        else []
    )
    # 兜底防自派：代码块提案中若把子任务指派给主管本人，清空指派交由负责人确认
    all_publish_proposals = []
    for item in raw_publish_proposals:
        if _is_self_assignee(item, member):
            item = dict(item, assigneeName="", assigneeId="")
        all_publish_proposals.append(item)

    approval_request = tool_approval_req or (signals.get("approval_request") if not loop_error else None)
    error_report = delivery_error(loop_error, model_mode=effective_mode) if loop_error else signals.get("error_report")
    if input_error:
        error_report["title"] = "引用文件准备失败"
        error_report["humanAction"] = "请在「修改任务 → 引用输入」检查原件或重新选择交付文件，再重试。"
    if approval_request:
        error_report = None

    published_tasks = all_publish_proposals if not approval_request and not error_report else []

    organize_task_deliverables(sandbox_root)

    showcase_dir = os.path.join(sandbox_root, SHOWCASE_DIR)
    staged_files = list_sandbox_files(showcase_dir)
    valid_files = []
    if not approval_request and not error_report:
        problems = []
        for entry in staged_files:
            path = entry["path"]
            file_problem = showcase_file_problem(os.path.join(showcase_dir, path), path, entry["size"])
            if file_problem == "文件属于过程资料":
                retain_unfinished_file(sandbox_root, path)
                continue
            if file_problem:
                problems.append(f"{path}：{file_problem}")
            else:
                valid_files.append(path)

        problem = "" if (effective_mode in ("image", "tts", "local_tts", "cloud_tts", "video") and valid_files) else text_delivery_problem(clean_text)
        note = task.get("note") or ""
        narration_requested = all(name in note for name in ("synthesize_narration_segments", "build_narration_timeline"))
        if narration_requested:
            delivered = {f"{SHOWCASE_DIR}/{path}" for path in valid_files}
            if not any(step.get("narrationFiles") and set(step["narrationFiles"]) <= delivered for step in tool_steps):
                problems.append("分段配音步骤须交付完整 WAV、时间轴 JSON 和 SRT，请执行 build_narration_timeline。")
        if resolved_inputs and _requests_remotion(task) and (not narration_requested or remotion_mode):
            videos = {step["videoPath"]: step.get("inputGroup") for step in tool_steps if step.get("videoPath")}
            delivered_groups = {
                videos.get(f"{SHOWCASE_DIR}/{path}") for path in valid_files if path.lower().endswith(".mp4")
            }
            missing_groups = sorted(required_video_groups - delivered_groups)
            if missing_groups:
                problems.append("以下素材分组没有交付各自的配音视频：" + "、".join(missing_groups))
            elif not any(path.lower().endswith(".mp4") for path in valid_files):
                problems.append("任务要求动效视频，但没有生成可用的 .mp4。")
        if remotion_mode == "freeform":
            remotion_steps = [step for step in tool_steps if step.get("tool") == "render_remotion_video"]
            used_template = any(
                step.get("videoMode") == "template" or step.get("composition") == "NewsFlash"
                for step in remotion_steps
            )
            if used_template:
                problems.append(
                    "动效模式为自由（Freeform），但交付时走了 NewsFlash 模板模式，判为不合格；"
                    "请完全自写 React/Remotion TSX 并以 mode='freeform' 重新渲染。"
                )
            elif not any(path.lower().endswith(".mp4") for path in valid_files):
                problems.append("动效模式为自由（Freeform），未生成以 mode='freeform' 渲染的 .mp4 视频。")
        if remotion_mode == "briefing":
            briefing_videos = {
                step["videoPath"] for step in tool_steps
                if step.get("tool") == "render_remotion_video" and step.get("composition") == "NewsBriefing"
            }
            if not any(f"{SHOWCASE_DIR}/{path}" in briefing_videos for path in valid_files):
                problems.append(
                    "动效模式为新闻简报模板，但没有用 template='NewsBriefing' 渲染出 .mp4；"
                    "请按新闻简报 Skill 填 props 后重新渲染。"
                )
        if remotion_mode == "briefing2":
            briefing2_videos = {
                step["videoPath"] for step in tool_steps
                if step.get("tool") == "render_remotion_video" and step.get("composition") == "NewsBriefing2"
            }
            if not any(f"{SHOWCASE_DIR}/{path}" in briefing2_videos for path in valid_files):
                problems.append(
                    "动效模式为新闻简讯2.0模板，但没有用 template='NewsBriefing2' 渲染出 .mp4；"
                    "请按新闻简讯2.0 Skill 填 props 后重新渲染。"
                )
        if effective_mode == "image" and not any(
            os.path.splitext(path)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif") for path in valid_files
        ):
            problems.append("生图模式未生成有效图片文件。")
        if effective_mode in ("tts", "local_tts", "cloud_tts") and not any(
            os.path.splitext(path)[1].lower() in (".wav", ".mp3", ".ogg", ".m4a") for path in valid_files
        ):
            problems.append("语音合成模式未生成有效音频文件。")
        if effective_mode == "video" and not any(
            os.path.splitext(path)[1].lower() in (".mp4", ".webm", ".mov") for path in valid_files
        ):
            problems.append("视频生成模式未生成有效视频文件。")
        contract = delivery_contract(task)
        if not contract.get("format"):  # 任务卡写明了交付格式时，格式、数量与时长都按交付要求检查，不再从正文里猜
            if effective_mode == "text" and requires_word_file(task) and not any(path.lower().endswith(".docx") for path in valid_files):
                problems.append("任务要求交付 Word 文档，但未在「结果展示/」生成可读取的 .docx 文件（请调用 export_word_docx 导出）。")
            if effective_mode == "text":
                for label, exts in required_file_formats(task):
                    if not any(path.lower().endswith(exts) for path in valid_files):
                        problems.append(f"任务要求交付 {label}（{'/'.join(exts)}），但「结果展示/」里没有可读取的该格式文件。")
            for label, exts, need in required_file_counts(task):
                have = sum(1 for path in valid_files if path.lower().endswith(exts))
                if have < need:
                    problems.append(f"任务要求 {need} {label}，实际只交付了 {have} 个可用文件。")
        problems.extend(contract_problems(contract, showcase_dir, valid_files, tool_steps))
        if not valid_files and not clean_text and not all_publish_proposals:
            problems.append("没有收到最终正文，也没有生成成品文件。")
        if problem:
            problems.insert(0, problem)
        tools_unsupported = any(step.get("tool") == TOOLS_UNSUPPORTED_TOOL for step in tool_steps)
        if problems and tools_unsupported:
            problems.insert(0, TOOLS_UNSUPPORTED_SUMMARY + "。")
        if problems:
            error_report = delivery_error(" ".join(problems), model_mode=effective_mode)
            if tools_unsupported:
                error_report["humanAction"] = "请在「人员」中为该员工换一个支持工具调用的模型，再点「按说明重新执行」。"
            published_tasks = []

    if approval_request or error_report:
        if error_report and round_checkpoint:
            last_step = tool_steps[-1] if tool_steps else None
            remaining = f"剩余工作：{round_checkpoint['remaining']}"
            if last_step:
                remaining += f"。最后一次工具调用：{last_step['tool']}（{last_step['summary']}）"
            files = "、".join(entry["path"] for entry in staged_files[:8])
            error_report["reason"] = f"{error_report['reason']}\n{remaining}。阶段产出：{files or '暂无成品文件'}。"
        if not round_request:
            for entry in list_sandbox_files(showcase_dir):
                retain_unfinished_file(sandbox_root, entry["path"])
        valid_files = []
    elif not valid_files and (clean_text or all_publish_proposals):
        title = task.get("title") or "任务结果"
        fallback_md = clean_text or f"已规划 {len(all_publish_proposals)} 条子任务。"
        with open(os.path.join(showcase_dir, "结果说明.md"), "w", encoding="utf-8") as fh:
            fh.write(f"# {title}\n\n{fallback_md}\n")
        valid_files.append("结果说明.md")

    showcase_files = [f"{SHOWCASE_DIR}/{path}" for path in valid_files]
    file_groups = delivery_file_groups(valid_files, resolved_inputs, tool_steps)
    process_before = [
        f"{PROCESS_DIR}/{f['path']}"
        for f in list_sandbox_files(os.path.join(sandbox_root, PROCESS_DIR))
        if f["path"] not in ("output.md", "meta.json")
    ]

    # 写入完整执行日志报告到 过程资料/output.md
    round_label = (
        f"第 {round_number} 轮任务 · Step {step_number or 1}"
        if round_number and int(round_number) >= 1
        else "常规执行"
    )
    task_code = str(task.get("taskCode") or "").strip()
    task_level = {"sub": "子任务（S）", "group": "任务组（G）"}.get(
        str(task.get("taskLevel") or "").strip().lower(), "主任务（M）")
    emp_id_bit = f" · ID {member.get('employeeId')}" if member.get("employeeId") else ""
    md_lines = [
        f"# {task.get('title') or '未命名任务'}（完整执行留档）",
        "",
        f"- **任务编号**：`{task_code or '未编号'}`（{task_level}）",
        f"- **执行轮次**：{round_label}",
        f"- **执行员工**：{member.get('name') or 'AI 员工'}（{member.get('role') or ''}{emp_id_bit}）",
        f"- **使用模型**：`{model}`（{provider}）",
        f"- **产出时间**：{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        f"- **结果展示目录**：`workspaces/{workspace_dir}/outputs/{folder_name}/{SHOWCASE_DIR}/`",
        f"- **过程资料目录**：`workspaces/{workspace_dir}/outputs/{folder_name}/{PROCESS_DIR}/`",
        f"- **工具调用步数**：{len(tool_steps)} 步",
        "",
    ]

    if showcase_files:
        md_lines.append("## 结果展示文件（交付成品）")
        md_lines.append("")
        for fp in showcase_files:
            md_lines.append(f"- `{fp}`")
        md_lines.append("")

    if resolved_inputs:
        md_lines.extend(["## 本轮输入素材", "", describe_inputs(resolved_inputs), ""])

    if process_before:
        md_lines.append("## 过程资料文件（脚本与原始数据）")
        md_lines.append("")
        for fp in process_before:
            md_lines.append(f"- `{fp}`")
        md_lines.append("")

    if tool_steps:
        md_lines.append("## 工具执行轨迹")
        md_lines.append("")
        for st in tool_steps:
            mark = "✓" if st["ok"] else "✕"
            md_lines.append(
                f"{st['step']}. `{st['tool']}({st['args']})` — {mark} {st['summary']}（{st['durationMs']}ms）"
            )
        md_lines.append("")

    if error_report:
        md_lines.extend(["## 未完成原因", "", error_report["reason"], ""])

    md_lines.extend([
        "---",
        "",
        final_text,
        "",
    ])

    with open(os.path.join(sandbox_root, PROCESS_DIR, "output.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(md_lines))

    process_files = [
        f"{PROCESS_DIR}/{f['path']}"
        for f in list_sandbox_files(os.path.join(sandbox_root, PROCESS_DIR))
        if f["path"] != "meta.json"
    ]
    all_files = showcase_files + process_files

    raw_level = str(task.get("taskLevel") or "").strip().lower()
    meta_level = raw_level if raw_level in ("sub", "group") else "main"
    meta = {
        "taskId": task.get("id", ""),
        "taskCode": task_code,
        "taskLevel": meta_level,
        "groupStepId": task.get("groupStepId", ""),
        "groupRunId": task.get("groupRunId", ""),
        "taskTitle": task.get("title", ""),
        "roundNumber": int(round_number) if round_number and int(round_number) >= 1 else 0,
        "stepNumber": int(step_number) if step_number and int(step_number) >= 1 else (1 if round_number and int(round_number) >= 1 else 0),
        "memberId": member.get("id", ""),
        "memberEmployeeId": str(member.get("employeeId") or ""),
        "memberName": member.get("name", ""),
        "provider": provider,
        "model": model,
        "folderName": folder_name,
        "showcaseFiles": showcase_files,
        "fileGroups": file_groups,
        "resolvedInputs": resolved_inputs,
        "files": all_files,
        "toolSteps": tool_steps,
        "status": "awaiting_approval" if approval_request else "failed" if error_report else "completed",
        "errorReport": error_report,
        "publishedTasks": published_tasks,
        "savedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    with open(os.path.join(sandbox_root, PROCESS_DIR, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)

    result_dir = PROCESS_DIR if approval_request or error_report else SHOWCASE_DIR
    return {
        "ok": True,
        "text": "" if error_report else clean_text if approval_request else (
            clean_text or "已交付：" + "、".join(valid_files)
        ),
        "model": model,
        "provider": provider,
        "workspaceDir": workspace_dir,
        "folderName": folder_name,
        "relativePath": f"workspaces/{workspace_dir}/outputs/{folder_name}/{result_dir}/",
        "approvalRequest": approval_request,
        "errorReport": error_report,
        "publishedTasks": published_tasks,
        "showcaseFiles": showcase_files,
        "fileGroups": file_groups,
        "resolvedInputs": resolved_inputs,
        "files": all_files,
        "toolSteps": tool_steps,
        **({"_roundCheckpoint": round_request} if round_request else {}),
    }
