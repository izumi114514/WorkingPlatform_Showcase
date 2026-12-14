#!/usr/bin/env python3
"""工具总表：向模型说明有哪些工具（DeepSeek / Gemini 两种格式）、按名字调用工具、记录调用摘要。

从 agent_runtime.py 拆出，逻辑未改。
"""


from agent.execution import check_execution_cancelled
from agent.sandbox import REPORT_DOCX
from agent.tools_basic import tool_export_word_docx, tool_fetch_url, tool_list_files, tool_read_file, tool_run_python, tool_web_search, tool_write_file
from agent.tools_fonts import tool_get_project_fonts
from agent.tools_library import library_check_active, tool_check_library_duplicates
from agent.tools_image import tool_generate_images
from agent.tools_video import tool_render_remotion_video
from agent.tools_narration import tool_build_narration_timeline, tool_synthesize_narration_segments, tool_synthesize_speech, tool_transcribe_narration
from agent.approval import _is_self_assignee, _normalize_publish_task_item


def execute_tool(name, args, sandbox_root, staged_publish_tasks=None, is_manager=False, current_member=None, source_output_dir="", allow_pending_review=False):
    check_execution_cancelled()
    if not isinstance(args, dict):
        args = {}
    if name == "web_search":
        return tool_web_search(args)
    if name == "fetch_url":
        return tool_fetch_url(args)
    if name == "write_file":
        return tool_write_file(args, sandbox_root)
    if name == "read_file":
        return tool_read_file(args, sandbox_root)
    if name == "list_files":
        return tool_list_files(args, sandbox_root)
    if name == "export_word_docx":
        return tool_export_word_docx(args, sandbox_root)
    if name == "transcribe_narration":
        return tool_transcribe_narration(args, sandbox_root)
    if name == "synthesize_speech":
        return tool_synthesize_speech(args, sandbox_root)
    if name == "synthesize_narration_segments":
        return tool_synthesize_narration_segments(args, sandbox_root)
    if name == "build_narration_timeline":
        return tool_build_narration_timeline(args, sandbox_root)
    if name == "render_remotion_video":
        return tool_render_remotion_video(args, sandbox_root, source_output_dir=source_output_dir,
                                          allow_pending_review=allow_pending_review)
    if name == "generate_images":
        return tool_generate_images(args, sandbox_root)
    if name == "get_project_fonts":
        return tool_get_project_fonts(args, sandbox_root)
    if name == "run_python":
        return tool_run_python(args, sandbox_root)
    if name == "check_library_duplicates":
        return tool_check_library_duplicates(args, sandbox_root)
    if name == "publish_todo_task":
        if not is_manager:
            return {"ok": False, "error": "当前任务无权发布子任务（仅主管执行主任务 M 时可派发 S 级子任务，禁止转派三级子任务）"}
        norm = _normalize_publish_task_item(args)
        if not norm:
            return {"ok": False, "error": "任务标题 title 不能为空"}
        if _is_self_assignee(norm, current_member):
            return {"ok": False, "error": "禁止将子任务指派给自己，请指派给其他团队成员，或直接在本任务中完成交付"}
        if isinstance(staged_publish_tasks, list):
            staged_publish_tasks.append(norm)
            cnt = len(staged_publish_tasks)
        else:
            cnt = 1
        return {
            "ok": True,
            "staged": True,
            "count": cnt,
            "task": norm,
            "message": f"已登记拟发布待做任务「{norm['title']}」（当前共 {cnt} 条），将在本次汇总后按你的主管发布权限放行或提交负责人审批。",
        }
    return {"ok": False, "error": f"未知工具: {name}"}


def summarize_tool_args(name, args):
    if not isinstance(args, dict):
        return ""
    if name == "web_search":
        q = str(args.get("query") or "")[:60]
        fresh = str(args.get("freshness") or "").strip().lower()
        return f"{q} [{fresh}]" if fresh and fresh != "any" else q
    if name == "fetch_url":
        return str(args.get("url") or "")[:72]
    if name in ("write_file", "read_file", "list_files"):
        return str(args.get("relative_path") or args.get("path") or ".")[:60]
    if name == "export_word_docx":
        return str(args.get("filename") or args.get("relative_path") or args.get("path") or REPORT_DOCX)[:60]
    if name == "transcribe_narration":
        return str(args.get("audio_file") or args.get("input_group") or "自动选取音轨")[:60]
    if name == "synthesize_speech":
        return str(args.get("text") or "")[:42] + "…"
    if name == "synthesize_narration_segments":
        return str(args.get("storyboard_file") or "")[:60]
    if name == "build_narration_timeline":
        return str(args.get("manifest_file") or "")[:60]
    if name == "render_remotion_video":
        fn = str(args.get("filename") or "动效视频.mp4")[:42]
        mode = str(args.get("mode") or ("freeform" if (args.get("scene_tsx") or args.get("scene_file")) else "template"))
        speed = args.get("speed")
        speed_tag = f" · {speed}x" if isinstance(speed, (int, float)) and not isinstance(speed, bool) else ""
        return f"{fn} ({mode}{speed_tag})"
    if name == "generate_images":
        if args.get("plan_file"):
            return str(args.get("plan_file"))[:60]
        if isinstance(args.get("items"), list):
            return f"{len(args['items'])} 张配图" + (f" · {args.get('model')}" if args.get("model") else "")
        return str(args.get("filename") or args.get("prompt") or "生图")[:50]
    if name == "get_project_fonts":
        fonts = args.get("fonts")
        if isinstance(fonts, list) and fonts:
            return ", ".join(str(x) for x in fonts[:4])[:60]
        if isinstance(fonts, str) and fonts.strip():
            return fonts.strip()[:60]
        return "查看可用字体列表"
    if name == "run_python":
        return str(args.get("script_name") or "code/run_script.py")[:60]
    if name == "check_library_duplicates":
        if isinstance(args.get("items"), list) and args["items"]:
            return f"{len(args['items'])} 条候选"
        return str(args.get("draft_file") or "")[:60]
    if name == "publish_todo_task":
        title = str(args.get("title") or "")[:40]
        assignee = str(args.get("assignee_name") or args.get("assigneeName") or "").strip()
        return f"{title} → {assignee}" if assignee else title
    return ""


def summarize_tool_result(name, res):
    if not isinstance(res, dict):
        return ""
    if not res.get("ok"):
        return str(res.get("error") or "失败")[:90]
    if name == "web_search":
        filtered = int(res.get("filteredOutCount") or 0)
        extra = f"（已过滤 {filtered} 条非当日/超时效）" if filtered else ""
        return f"检索到 {res.get('count', 0)} 条结果{extra}"
    if name == "fetch_url":
        return f"HTTP {res.get('status', 200)}，获取 {len(res.get('content') or '')} 字符"
    if name == "write_file":
        return f"写入 {res.get('path')}（{res.get('bytes', 0)} 字节）"
    if name == "read_file":
        return f"读取 {res.get('path')}（{len(res.get('content') or '')} 字符）"
    if name == "list_files":
        return f"共 {res.get('count', 0)} 个文件"
    if name == "export_word_docx":
        return f"导出 {res.get('path')}（{res.get('bytes', 0)} 字节）"
    if name == "transcribe_narration":
        count = len(res.get("needsReview") or [])
        return f"识别 {res['segmentsCount']} 段语音" + (f"，{count} 个段落切点待核对" if count else "")
    if name == "synthesize_narration_segments":
        return f"完成 {res['count']} 段配音，复用 {res['reused']} 段"
    if name == "build_narration_timeline":
        return f"生成 {res['count']} 段时间轴、WAV 和 SRT（{res['totalFrames']} 帧）"
    if name == "render_remotion_video":
        accel = str(res.get("hardwareAcceleration") or "")
        accel_bit = f" · GPU {accel}" if accel and accel != "cpu" else ""
        return f"渲染 {res.get('path')}（{res.get('resolution') or ''}{accel_bit} · {res.get('bytes', 0)} 字节）"
    if name == "generate_images":
        return f"完成 {res.get('count', 0)} 张配图（新生成 {res.get('generated', 0)}，复用 {res.get('reused', 0)}）"
    if name == "get_project_fonts":
        if res.get("mode") == "copy":
            return f"已复制 {res.get('count', 0)} 个字体到 过程资料/fonts/"
        return f"可用字体 {res.get('count', 0)} 个"
    if name == "run_python":
        return f"退出码 {res.get('returncode', 0)}，stdout {len(res.get('stdout') or '')} 字符"
    if name == "check_library_duplicates":
        return str(res.get("summary") or "查重完成")[:90]
    if name == "publish_todo_task":
        t = (res.get("task") or {}).get("title") or ""
        return f"已登记拟发布任务：{t[:42]}"
    return "完成"


TOOL_SPECS = [
    {
        "name": "web_search",
        "description": "实时联网搜索资料、新闻、行情价格或权威数据接口，返回标题、链接、摘要及统一换算后的北京时间（UTC+8）发布日期。查今日/当天新闻时请传 freshness='today'（严格按北京时间自然日过滤，自动剔除昨日及更早新闻）。",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "搜索关键词（中英文均可，尽量精确包含主题与当日北京时间日期）"},
                "max_results": {"type": "integer", "description": "返回条数，默认 6，最多 10"},
                "freshness": {
                    "type": "string",
                    "enum": ["any", "today", "day", "week", "month"],
                    "description": "时间过滤：today=严格北京时间今日自然日（自动过滤昨日及更早新闻并优先搜新闻源）、day=近24小时、week=近7天、month=近30天、any=不限。关键词含「今日/今天/当天」时留空会自动按 today 处理。",
                },
                "news": {
                    "type": "boolean",
                    "description": "是否优先检索新闻源（带发布时间与媒体来源），freshness='today' 时默认开启。",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "fetch_url",
        "description": "直接抓取公开网页正文、JSON 接口或 CSV 数据（如行情接口、新闻详情页）。",
        "parameters": {
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "完整的 http:// 或 https:// 网址"},
                "max_chars": {"type": "integer", "description": "最多返回字符数，默认 12000"},
            },
            "required": ["url"],
        },
    },
    {
        "name": "write_file",
        "description": "在当前任务产出目录内创建或覆盖文件。给人类直接看的最终成果（如文字简报 .md、交互图表 .html、图片 .svg）必须写入「结果展示/」；脚本和原始中间数据写入「过程资料/」。仅允许相对路径。",
        "parameters": {
            "type": "object",
            "properties": {
                "relative_path": {"type": "string", "description": "相对路径，例如：结果展示/黄金走势图.html、结果展示/黄金周报.md 或 过程资料/data/prices.csv"},
                "content": {"type": "string", "description": "完整的 UTF-8 文本内容"},
            },
            "required": ["relative_path", "content"],
        },
    },
    {
        "name": "read_file",
        "description": "读取当前任务专属产出文件夹内已有文件的内容。",
        "parameters": {
            "type": "object",
            "properties": {
                "relative_path": {"type": "string", "description": "相对路径"},
                "max_chars": {"type": "integer", "description": "最多读取字符数，默认 12000"},
            },
            "required": ["relative_path"],
        },
    },
    {
        "name": "list_files",
        "description": "列出当前任务专属产出文件夹内的所有文件及大小。",
        "parameters": {
            "type": "object",
            "properties": {
                "relative_path": {"type": "string", "description": "相对子目录，默认 ."},
            },
            "required": [],
        },
    },
    {
        "name": "export_word_docx",
        "description": "使用内置零依赖引擎将 Markdown 正文直接导出为规范的 Word（.docx）文档并自动落盘至「结果展示/」，无需运行 Python 脚本。任务要求输出多份 Word 时，请按各自指定文件名分别多次调用本工具；正文很长时也可先用 write_file 写入「过程资料/」再通过 source_md 转换。",
        "parameters": {
            "type": "object",
            "properties": {
                "filename": {
                    "type": "string",
                    "description": "目标 Word 文件名或相对路径（自动归入「结果展示/」并补全 .docx 后缀），例如：今日经济新闻20261204.docx 或 结果展示/今日科技新闻20261204.docx",
                },
                "title": {
                    "type": "string",
                    "description": "文档主标题（若正文首行未以 # 开头，将自动作为文档大标题；留空则使用文件名）",
                },
                "markdown": {
                    "type": "string",
                    "description": "完整的 Markdown 正文内容（支持各级标题、加粗、有序/无序列表、表格与超链接；与 source_md 二选一）",
                },
                "source_md": {
                    "type": "string",
                    "description": "可选：已通过 write_file 写入沙盒的 Markdown 源文稿相对路径（例如 过程资料/econ_draft.md），用于长文直接转 Word",
                },
                "font_cn": {
                    "type": "string",
                    "description": "可选：中文字体名称，默认 Microsoft YaHei（微软雅黑），可按任务要求填写如 微软雅黑/宋体/黑体/楷体",
                },
            },
            "required": ["filename"],
        },
    },
    {
        "name": "transcribe_narration",
        "description": "在本机用 Whisper 识别任务沙盒或已挂载的音频，配合播音稿输出 SRT 字幕和毫秒时间轴 JSON。script_file 必填：原稿决定字幕文字与分段切点，只给音轨会直接报错。制作同步新闻动效时，同一分组分别调用，再把 timelinePath 原样传给 render_remotion_video。",
        "parameters": {
            "type": "object",
            "properties": {
                "audio_file": {"type": "string", "description": "指定音频相对路径。分组或本轮只有一份音轨时可省略。"},
                "input_group": {"type": "string", "description": "引用素材分组名。多组配音应分别调用并指定组名。"},
                "script_file": {"type": "string", "description": "必填，原播音稿相对路径，支持 Markdown、TXT、Word。稿件按开场、每条新闻、结尾分段，顺序必须和分镜一致；字幕文字与切点都由它决定。"},
                "language": {"type": "string", "description": "音频语言，默认 zh。英文用 en，其他可用语言码或 auto。"},
            },
            "required": ["script_file"],
        },
    },
    {
        "name": "synthesize_speech",
        "description": "在本机用 Piper 离线合成中文配音（不联网、不消耗云端额度），输出 .wav 到「结果展示/」。适合快速配音、按段落分开配音，或给 Remotion 视频提供音轨。",
        "parameters": {
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "要合成的中文文本，可带标点与换行。单次建议不超过 2000 字，长稿分段调用。"},
                "filename": {"type": "string", "description": "输出文件名，自动补 .wav 并放入「结果展示/」，例如 今日科技新闻.wav。"},
                "voice": {"type": "string", "description": "音色名，默认 zh_CN-huayan-medium（女声）。"},
                "length_scale": {"type": "number", "description": "语速系数：小于 1 更快，大于 1 更慢，默认 1.0。"},
                "sentence_silence": {"type": "number", "description": "句间停顿秒数，默认 0.25。"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "synthesize_narration_segments",
        "description": "按分镜 JSON 中的 scene_id 分段配音。分镜包含 scenes 数组，每段含 scene_id、display_text、tts_text，可选 caption_text。片段保存在过程资料，返回 manifestPath；相同文案、模型和音色时复用已有片段。",
        "parameters": {
            "type": "object",
            "properties": {
                "storyboard_file": {"type": "string", "description": "本任务内的分镜 JSON 路径。引用素材使用清单中的完整路径。"},
                "engine": {"type": "string", "enum": ["piper", "qwen", "gemini"], "description": "默认 piper，本地离线。"},
                "model": {"type": "string", "description": "可选，云端 TTS 模型。"},
                "voice": {"type": "string", "description": "可选。默认用负责人在工作台「查看音色」里为该引擎选定的音色（没选就用引擎默认音色）；只有任务正文写明了音色名时才传。"},
                "force_scene_ids": {"type": "array", "items": {"type": "string"}, "description": "可选，强制重新配音的 scene_id。"},
            },
            "required": ["storyboard_file"],
        },
    },
    {
        "name": "build_narration_timeline",
        "description": "读取本步分段配音的 manifestPath，拼接 WAV、按累计采样数生成切点，并交付人声 WAV、时间轴 JSON 与 SRT。返回 audioPath、timelinePath、subtitlePath。",
        "parameters": {
            "type": "object",
            "properties": {
                "manifest_file": {"type": "string", "description": "分段配音工具在本步返回的 manifestPath。"},
                "fps": {"type": "integer", "description": "与最终渲染一致的帧率，默认 30。"},
                "pause_ms": {"type": "integer", "description": "可选，片段之间追加的停顿毫秒数。默认用负责人在工作台「动画与音效」里设的配音段间停顿（没设就是 250）；只有任务正文写明了停顿时长时才传。"},
                "caption_mode": {"type": "string", "enum": ["whisper", "scene"], "description": "默认 whisper，逐句对齐。scene 每个片段一条字幕。"},
                "language": {"type": "string", "description": "Whisper 语言，默认 zh。"},
            },
            "required": ["manifest_file"],
        },
    },
    {
        "name": "render_remotion_video",
        "description": "基于工作台内置 Remotion 底座渲染高清 MP4 动效视频并自动落盘至「结果展示/」。支持双模式自由切换：1）模板模式（mode='template'，传入结构化 props JSON 即可稳定出片；内置 NewsFlash 新闻快讯模板、NewsBriefing 新闻简报模板（横屏演播室版式）与 NewsBriefing2 新闻简讯2.0模板（明亮演播室多版式 + 色块转场 + 支持横竖屏切换，填 stories 列表））；2）自由模式（mode='freeform'，传入自定义 React/Remotion 组件 TSX 源码 scene_tsx 或先 write_file 写好再传 scene_file，编译报错会直接返回便于自修重试）。两种模式均支持通过 audio_file 挂载配音音频（传 'auto' 或引用产出中的 .wav 文件名）。",
        "parameters": {
            "type": "object",
            "properties": {
                "mode": {
                    "type": "string",
                    "description": "渲染模式：'template'（模板模式，稳定快速）或 'freeform'（自由编写 TSX 动效组件模式）",
                },
                "filename": {
                    "type": "string",
                    "description": "输出 MP4 文件名（自动归入「结果展示/」并补全 .mp4 后缀），例如：今日经济新闻动效20261204.mp4",
                },
                "template": {
                    "type": "string",
                    "description": "模板模式下的内置模板名：'NewsFlash'（新闻快讯）、'NewsBriefing'（新闻简报）或 'NewsBriefing2'（新闻简讯2.0）",
                },
                "props": {
                    "type": "string",
                    "description": "JSON 字符串参数。NewsFlash 模板格式示例：{\"title\":\"今日经济新闻TOP10\",\"subtitle\":\"2026年12月4日\",\"badge\":\"财经速递\",\"theme\":\"finance\",\"items\":[{\"headline\":\"标题\",\"summary\":\"摘要\",\"tag\":\"宏观\",\"metric\":\"+5%\",\"durationSec\":5}],\"footerNote\":\"每日速递\"}。NewsBriefing 模板格式示例：{\"programName\":\"今日经济新闻\",\"date\":\"2026年12月5日\",\"openingTitle\":\"十大要闻\",\"stories\":[{\"tag\":\"外汇市场\",\"mood\":\"bullish\",\"headline\":\"第一行\\n第二行\",\"subheadline\":\"一句话补充\",\"points\":[\"要点1\",\"要点2\",\"要点3\"],\"keyData\":{\"label\":\"标签\",\"value\":\"+12.5%\",\"note\":\"说明\"},\"chart\":{\"type\":\"bars\",\"items\":[{\"label\":\"A\",\"value\":3}]}}]}",
                },
                "scene_tsx": {
                    "type": "string",
                    "description": "自由模式（mode='freeform'）的自定义 React/Remotion TSX 源码，须 export default 组件（仅可导入 react 与 remotion）",
                },
                "scene_file": {
                    "type": "string",
                    "description": "可选：自由模式下已通过 write_file 写入沙盒的 .tsx 文件相对路径（长代码推荐先写文件再引用）",
                },
                "duration_sec": {
                    "type": "number",
                    "description": "自由模式视频总时长（秒），默认 8；若挂载了 .wav 音频且留空则自动匹配音频时长",
                },
                "audio_file": {
                    "type": "string",
                    "description": "配音音轨。本轮有引用素材时使用清单中的完整相对路径。多组素材优先传 input_group。",
                },
                "input_group": {
                    "type": "string",
                    "description": "已挂载的素材分组名。按该组唯一音轨挂配音，多组视频每组单独调用。",
                },
                "narration_timeline": {
                    "type": "string",
                    "description": "模板音画同步用时间轴路径，使用 transcribe_narration 或 build_narration_timeline 返回的 timelinePath。必须与同一份音频和分镜配对，切点待核对时会报错。NewsBriefing / NewsBriefing2 的时间轴段数等于 stories 数，或多出开场和结尾两段。",
                },
                "width": {
                    "type": "integer",
                    "description": "视频宽度（像素）。横屏默认 1920（1080p），竖屏传 1080；短边低于 1080 会被自动抬到 1080p",
                },
                "height": {
                    "type": "integer",
                    "description": "视频高度（像素）。横屏默认 1080，竖屏传 1920；短边低于 1080 会被自动抬到 1080p",
                },
                "fps": {
                    "type": "integer",
                    "description": "帧率，默认 30",
                },
                "speed": {
                    "type": "number",
                    "description": "可选：成片播放倍速（0.5～2.5，1.0 = 原速，画面与配音同速不变调）。默认不传即可，自动沿用用户在设置中配置的「成片倍速」（默认 1.25x）；仅当任务明确要求其他倍速（如原速 1.0 或 1.5 倍速）时传入。",
                },
            },
            "required": ["filename"],
        },
    },
    {
        "name": "generate_images",
        "description": (
            "调用云端生图模型（支持阿里云百炼 qwen-image-3.0 / z-image-turbo / qwen-image-3.0-pro / wan2.7-image "
            "以及 fal.ai 的 fal/z-image-turbo；未传 model 时自动按生图设置里的优先/次优先模型执行）"
            "批量或单张生成配图并落盘至「结果展示/」。"
            "仅在任务明确要求生成图片/配图/封面时调用，普通调研或写作任务禁止主动调用。"
            "单任务默认上限 15 张，超出需负责人审批；重跑自动复用同参数缓存不重复扣费。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "description": "批量生图清单（推荐用于多张配图）；每项含 prompt（必填）及可选 filename、size、negative_prompt、seed。",
                    "items": {
                        "type": "object",
                        "properties": {
                            "prompt": {"type": "string", "description": "画面描述（支持中英文，写清主体、构图、风格与光线）"},
                            "filename": {"type": "string", "description": "输出文件名，如 cover.png 或 news01.png（默认落盘至 output_dir）"},
                            "size": {"type": "string", "description": "单张分辨率，如 1280*720（16:9横屏）、1024*1024（1:1方图）、720*1280（9:16竖屏）"},
                            "negative_prompt": {"type": "string", "description": "可选：不希望出现在画面里的元素"},
                            "seed": {"type": "integer", "description": "可选：随机种子（0~2147483647）"},
                            "scene_id": {"type": "string", "description": "可选：关联分镜编号（如 cover / news01）"},
                        },
                        "required": ["prompt"],
                    },
                },
                "plan_file": {
                    "type": "string",
                    "description": "可选：已用 write_file 写入沙盒的配图计划 JSON 路径（如 过程资料/配图计划.json，格式为数组或 {\"items\":[...]}），适合一次生成较多图片。",
                },
                "prompt": {
                    "type": "string",
                    "description": "单张生图快捷参数：直接传画面描述（不传 items/plan_file 时使用）。",
                },
                "filename": {
                    "type": "string",
                    "description": "单张生图快捷文件名，如 封面.png。",
                },
                "model": {
                    "type": "string",
                    "description": "可选：阿里云百炼生图模型 ID。默认留空即可，自动按用户在「工具设置 → AI 批量生图 → 生图设置」中配置的优先/次优先模型执行；仅当任务明确要求指定其他模型时传入。",
                },
                "size": {
                    "type": "string",
                    "description": "可选：整批默认分辨率（宽*高），如 1280*720、1024*1024；总像素需在 512*512 至 2048*2048 之间。",
                },
                "output_dir": {
                    "type": "string",
                    "description": "可选：输出子目录（相对路径），默认 结果展示；例如 结果展示/配图。",
                },
                "prompt_extend": {
                    "type": "boolean",
                    "description": "是否开启百炼提示词智能扩写（z-image-* 默认 false 以省一半费用，其他模型默认 true）。",
                },
                "force_regenerate": {
                    "type": "boolean",
                    "description": "是否忽略同参数缓存并强制重绘，默认 false（修改提示词、尺寸、seed 或模型时会自动重新生成）。",
                },
            },
            "required": [],
        },
    },
    {
        "name": "get_project_fonts",
        "description": "查看项目内置字体库（微软雅黑、黑体、宋体、楷体、思源黑体/宋体、Arial、Consolas 及用户自定义字体），并将所需字体复制到当前任务沙盒的「过程资料/fonts/」。在 Python 脚本中绘制封面、海报或图表需要中英文字体时，必须优先使用本工具获取沙盒内字体路径，严禁扫描 C:\\Windows\\Fonts 或联网下载字体。",
        "parameters": {
            "type": "object",
            "properties": {
                "fonts": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "可选：需要复制到任务沙盒的字体文件名或中文名列表（如 [\"simhei.ttf\", \"msyhbd.ttc\"]、[\"黑体\"] 或 [\"all\"]）；留空则仅返回可用字体清单。",
                },
            },
            "required": [],
        },
    },
    {
        "name": "run_python",
        "description": "在当前任务产出目录内保存并运行 Python 3 脚本，用于拉取公开数据接口、清洗计算数据或生成图表/HTML/CSV 文件。脚本默认存放在「过程资料/code/」，面向人类的图表/简报请输出到「结果展示/」。注意：脚本执行时的当前工作目录（cwd）已经是当前任务沙盒根目录，读写文件请直接写相对路径（如「结果展示/报告.md」「过程资料/data/raw.json」「过程资料/inputs/...」），不要使用 ../ 或 ../../ 向上跳转。若脚本需要加载中英文字体绘图/叠字，请先调用 get_project_fonts 复制到「过程资料/fonts/」再引用，禁止访问系统目录 C:\\Windows\\Fonts。",
        "parameters": {
            "type": "object",
            "properties": {
                "code": {"type": "string", "description": "可独立运行的 Python 3 源代码（优先使用标准库 urllib/json/csv/math 等；当前工作目录 cwd 已是任务沙盒根目录，请直接用「结果展示/...」「过程资料/...」相对路径，禁止使用 ../ 向上跳转）"},
                "script_name": {"type": "string", "description": "脚本保存路径（相对路径），默认 过程资料/code/run_script.py"},
                "timeout_sec": {"type": "integer", "description": "超时时间（秒），默认 30，最长 45"},
            },
            "required": ["code"],
        },
    },
]


LIBRARY_CHECK_TOOL = "check_library_duplicates"
TOOL_SPECS.append({
    "name": LIBRARY_CHECK_TOOL,
    "description": "往期查重：把今天的候选新闻和步骤绑定的项目库里、今天之前最近几天的稿件逐条比对（日期和项目库由系统决定，无需传）。"
                   "链接相同判为 duplicate，标题或要点相近判为 suspect，并列出对应的往期日期和标题；是否剔除由你逐条判断。"
                   "初选候选后用 items 调用一次，定稿写入文件后再用 draft_file 复核一次。",
    "parameters": {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "description": "今天的候选新闻，每条一个对象（建议比最终条数多选 3~5 条）。",
                "items": {
                    "type": "object",
                    "properties": {
                        "title": {"type": "string", "description": "新闻标题"},
                        "summary": {"type": "string", "description": "一句话概括（可选，有助于识别换了说法的同一事件）"},
                        "urls": {"type": "array", "items": {"type": "string"}, "description": "这条新闻的信源链接（可选，强烈建议填写）"},
                    },
                    "required": ["title"],
                },
            },
            "draft_file": {
                "type": "string",
                "description": "已写好的稿件在当前任务目录内的相对路径（如 结果展示/速览20261212.md），用于定稿后复核；与 items 二选一。",
            },
        },
        "required": [],
    },
})


def visible_tool_names():
    """本次执行开放给模型的工具：往期查重只在步骤绑定了项目库时出现。"""
    names = {spec["name"] for spec in TOOL_SPECS} | {MANAGER_PUBLISH_TOOL_SPEC["name"]}
    if not library_check_active():
        names.discard(LIBRARY_CHECK_TOOL)
    return names


MANAGER_PUBLISH_TOOL_SPEC = {
    "name": "publish_todo_task",
    "description": "【主管专属】发布一条必做子任务，可指定优先级、执行人员与任务类别。工作台按主管设置自动建卡或启动，并记录发布人。",
    "parameters": {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "新任务标题（清晰简洁，建议 8~40 字）"},
            "note": {"type": "string", "description": "新任务的详细要求、交付物格式、背景信息与验收标准"},
            "priority": {
                "type": "string",
                "description": "优先级：normal（普通，默认）、high（重要）、urgent（紧急）",
            },
            "assignee_name": {
                "type": "string",
                "description": "建议指派的团队成员姓名（应从团队名单中选择，留空则待负责人指派）",
            },
            "category_name": {
                "type": "string",
                "description": "任务类别名称（可选，如产品规划、技术开发、调研分析、日常事务）",
            },
            "source_file": {
                "type": "string",
                "description": "绑定你刚产出的具体输入文件名（可选，例如：配音纯享版_口播正文.txt；派发配音/生图/视频等下游子任务时强烈建议填写）",
            },
        },
        "required": ["title", "note"],
    },
}


OPENAI_TOOLS = [
    {"type": "function", "function": spec}
    for spec in TOOL_SPECS
]


OPENAI_MANAGER_TOOLS = OPENAI_TOOLS + [
    {"type": "function", "function": MANAGER_PUBLISH_TOOL_SPEC}
]


TOOL_CATALOG_META = {
    "web_search": {
        "name": "联网搜索工具",
        "module": "agent/tools_basic.py",
        "icon": "🌐",
        "summary": "用于 AI 实时联网检索新闻、行情与公开资料",
    },
    "fetch_url": {
        "name": "网页抓取工具",
        "module": "agent/tools_basic.py",
        "icon": "🔗",
        "summary": "用于抓取公开网页正文、RSS、JSON 或 CSV 接口数据",
    },
    "write_file": {
        "name": "文件写入工具",
        "module": "agent/tools_basic.py",
        "icon": "📝",
        "summary": "用于在任务沙盒内创建或保存文稿、HTML、脚本与数据文件",
    },
    "read_file": {
        "name": "文件读取工具",
        "module": "agent/tools_basic.py",
        "icon": "📖",
        "summary": "用于读取当前任务产出目录中已有文件的内容",
    },
    "list_files": {
        "name": "目录查看工具",
        "module": "agent/tools_basic.py",
        "icon": "📂",
        "summary": "用于列出当前任务专属产出目录内的全部文件及大小",
    },
    "export_word_docx": {
        "name": "Word 导出工具",
        "module": "report_docx.py",
        "icon": "📄",
        "summary": "用于零依赖将 Markdown 直接导出为规范 .docx 文档（支持多份与中文字体）",
    },
    "transcribe_narration": {
        "name": "本地 Whisper 语音识别",
        "module": "whisper_runtime.py",
        "icon": "🎙️",
        "summary": "在本机生成 SRT 字幕和毫秒时间轴，可用原播音稿对齐 Remotion 分镜",
    },
    "synthesize_speech": {
        "name": "本地离线配音",
        "module": "piper_tts.py",
        "icon": "🎧",
        "summary": "在本机用 Piper 合成中文配音，完全离线、不消耗云端额度，输出 .wav",
    },
    "synthesize_narration_segments": {
        "name": "分段配音",
        "module": "narration_workflow.py",
        "icon": "🎙️",
        "summary": "按分镜逐段配音，支持 Piper、Qwen 和 Gemini，可复用已合成片段",
    },
    "build_narration_timeline": {
        "name": "生成配音时间轴",
        "module": "narration_workflow.py",
        "icon": "🎧",
        "summary": "拼接分段音频，生成可用于 Remotion 的切点、完整人声音轨和 SRT 字幕",
    },
    "render_remotion_video": {
        "name": "Remotion 动效视频",
        "module": "remotion_studio",
        "icon": "🎞️",
        "summary": "用于基于 Remotion 渲染 MP4 动效视频（支持模板/自由 TSX 双模式与配音挂轨）",
    },
    "generate_images": {
        "name": "AI 批量生图",
        "module": "dashscope_image.py",
        "icon": "🎨",
        "summary": "调用阿里云百炼（默认 qwen-image-3.0）生成单张或批量配图，单任务默认最多 15 张，超出需审批，支持缓存复用",
    },
    "get_project_fonts": {
        "name": "项目内置字体库",
        "module": "agent/tools_fonts.py",
        "icon": "🔤",
        "summary": "提供项目内置常用中英文字体（微软雅黑、黑体、思源黑体/宋体等），一键复制到任务沙盒供绘图与封面使用，无需访问系统目录",
    },
    "check_library_duplicates": {
        "name": "往期查重",
        "module": "agent/tools_library.py",
        "icon": "🔁",
        "summary": "步骤绑定项目库后可用：对比库里今天之前最近几天的 .md / .txt / .docx 稿件，标出重复和疑似重复的新闻",
    },
    "run_python": {
        "name": "Python 沙盒执行",
        "module": "agent/tools_basic.py",
        "icon": "🐍",
        "summary": "用于在沙盒内运行 Python 3 脚本进行数据清洗、计算与图表生成",
    },
    "publish_todo_task": {
        "name": "主管派发子任务",
        "module": "agent/tool_registry.py",
        "icon": "📋",
        "summary": "主管专属，用于发布子任务并按发布方式建卡或启动",
    },
}


def get_callable_tools_catalog():
    """返回当前运行时实际支持调用的工具清单（供工作台「调用工具」页签展示）。"""
    catalog = []
    ordered_specs = [(spec, "all") for spec in TOOL_SPECS] + [(MANAGER_PUBLISH_TOOL_SPEC, "manager")]
    for spec, scope in ordered_specs:
        fn_name = str(spec.get("name") or "").strip()
        if not fn_name:
            continue
        meta = TOOL_CATALOG_META.get(fn_name) or {}
        desc = str(meta.get("summary") or spec.get("description") or "").strip()
        catalog.append({
            "name": str(meta.get("name") or fn_name),
            "functionName": fn_name,
            "module": str(meta.get("module") or "agent_runtime.py"),
            "icon": str(meta.get("icon") or "⚙️"),
            "summary": desc,
            "scope": scope,
            "scopeLabel": "主管专属" if scope == "manager" else "全员可用",
        })
    return catalog


def _to_gemini_schema(node):
    if not isinstance(node, dict):
        return node
    out = {}
    for k, v in node.items():
        if k == "type" and isinstance(v, str):
            out[k] = v.upper()
        elif k == "properties" and isinstance(v, dict):
            out[k] = {pk: _to_gemini_schema(pv) for pk, pv in v.items()}
        elif k == "items" and isinstance(v, dict):
            out[k] = _to_gemini_schema(v)
        else:
            out[k] = v
    return out


GEMINI_TOOLS = [
    {
        "functionDeclarations": [
            {
                "name": spec["name"],
                "description": spec["description"],
                "parameters": _to_gemini_schema(spec["parameters"]),
            }
            for spec in TOOL_SPECS
        ]
    }
]


GEMINI_MANAGER_TOOLS = [
    {
        "functionDeclarations": GEMINI_TOOLS[0]["functionDeclarations"]
        + [
            {
                "name": MANAGER_PUBLISH_TOOL_SPEC["name"],
                "description": MANAGER_PUBLISH_TOOL_SPEC["description"],
                "parameters": _to_gemini_schema(MANAGER_PUBLISH_TOOL_SPEC["parameters"]),
            }
        ]
    }
]
