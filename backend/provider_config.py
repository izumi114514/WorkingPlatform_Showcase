"""从账号配置解析模型、渠道、素材和工具设置。"""

import os
import re

import agent_runtime
import state_store
from backend import runtime
from backend.workspace import directories


DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_ALIYUN_BASE_URL = "https://dashscope.aliyuncs.com"
ALIYUN_PRESET_VIDEO_MODELS = [
    {"id": "wan2.6-t2v", "label": "万相 2.6 文生视频 (wan2.6-t2v)"},
    {"id": "wan2.6-i2v", "label": "万相 2.6 图生视频 (wan2.6-i2v)"},
    {"id": "wan2.6-i2v-flash", "label": "万相 2.6 图生视频极速版 (wan2.6-i2v-flash)"},
    {"id": "wan2.5-t2v-preview", "label": "万相 2.5 文生视频 (wan2.5-t2v-preview)"},
    {"id": "wan2.5-i2v-preview", "label": "万相 2.5 图生视频 (wan2.5-i2v-preview)"},
    {"id": "wan2.2-t2v-plus", "label": "万相 2.2 文生视频 Plus (wan2.2-t2v-plus)"},
    {"id": "wan2.2-i2v-plus", "label": "万相 2.2 图生视频 Plus (wan2.2-i2v-plus)"},
    {"id": "wan2.1-t2v-turbo", "label": "万相 2.1 文生视频 Turbo (wan2.1-t2v-turbo)"},
    {"id": "wan2.1-t2v-plus", "label": "万相 2.1 文生视频 Plus (wan2.1-t2v-plus)"},
    {"id": "wan2.1-i2v-turbo", "label": "万相 2.1 图生视频 Turbo (wan2.1-i2v-turbo)"},
    {"id": "wan2.1-i2v-plus", "label": "万相 2.1 图生视频 Plus (wan2.1-i2v-plus)"},
]
def normalize_provider(raw):
    p = str(raw or "").strip().lower()
    if p in ("deepseek", "aliyun", "fal", "agy_cli", "gemini", "openai"):
        return p
    return "gemini"


def resolve_source_output_dir(req_data):
    ws = str(req_data.get("sourceWorkspaceDir") or "").strip()
    folder = str(req_data.get("sourceFolderName") or "").strip()
    if not ws or not folder:
        return ""
    try:
        _, ws_dir = directories.resolve_member_workspace(ws)
        candidate = os.path.abspath(os.path.join(ws_dir, "outputs", os.path.basename(folder)))
        if candidate.startswith(os.path.abspath(runtime.ws_root())) and os.path.isdir(candidate):
            return candidate
    except Exception:
        return ""
    return ""


def resolve_provider_credentials(provider, req_data, dotenv, fallback_providers=None):
    provider = normalize_provider(provider)
    fb = (fallback_providers or {}).get(provider) or {}
    if provider == "agy_cli":
        cli_path = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("AGY_CLI_PATH")
            or dotenv.get("AGY_CLI_PATH")
            or ""
        )
        # 校验本机 agy 可执行文件存在
        resolved = agent_runtime.resolve_agy_cli_binary(cli_path)
        return "", resolved
    if provider == "deepseek":
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("DEEPSEEK_API_KEY")
            or dotenv.get("DEEPSEEK_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("DEEPSEEK_BASE_URL")
            or dotenv.get("DEEPSEEK_BASE_URL")
            or DEFAULT_DEEPSEEK_BASE_URL
        ).rstrip("/")
        if not api_key:
            raise ValueError("未提供 DeepSeek API Key（请在前端配置或 .env 中填入）")
        return api_key, base_url

    if provider == "openai":
        oa_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("OPENAI_API_KEY")
            or dotenv.get("OPENAI_API_KEY")
            or ""
        )
        oa_base = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("OPENAI_BASE_URL")
            or dotenv.get("OPENAI_BASE_URL")
            or DEFAULT_OPENAI_BASE_URL
        ).rstrip("/")
        if not oa_key:
            raise ValueError("未提供 OpenAI API Key（请在前端配置或 .env 中填入）")
        return oa_key, oa_base

    if provider == "fal":
        fal_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("FAL_KEY")
            or os.environ.get("FAL_API_KEY")
            or dotenv.get("FAL_KEY")
            or dotenv.get("FAL_API_KEY")
            or ""
        )
        fal_key = re.sub(r"^(?:Key|Bearer)\s+", "", fal_key, flags=re.I).strip()
        fal_base = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("FAL_BASE_URL")
            or dotenv.get("FAL_BASE_URL")
            or "https://fal.run"
        ).rstrip("/")
        if not fal_key:
            raise ValueError("缺少 fal.ai API Key（请在「配置模型 → fal.ai」或 .env 中填入 FAL_KEY）")
        return fal_key, fal_base

    if provider == "aliyun":
        api_key = (
            (req_data.get("apiKey") or "").strip()
            or (fb.get("apiKey") or "").strip()
            or os.environ.get("ALIYUN_API_KEY")
            or os.environ.get("DASHSCOPE_API_KEY")
            or dotenv.get("ALIYUN_API_KEY")
            or dotenv.get("DASHSCOPE_API_KEY")
            or ""
        )
        base_url = (
            (req_data.get("baseUrl") or "").strip()
            or (fb.get("baseUrl") or "").strip()
            or os.environ.get("ALIYUN_BASE_URL")
            or os.environ.get("DASHSCOPE_BASE_URL")
            or dotenv.get("ALIYUN_BASE_URL")
            or dotenv.get("DASHSCOPE_BASE_URL")
            or DEFAULT_ALIYUN_BASE_URL
        ).rstrip("/")
        if not api_key:
            raise ValueError("未提供阿里云百炼 API Key（请在前端「配置模型 → 阿里云百炼」或 .env 中填入 ALIYUN_API_KEY）")
        return api_key, base_url

    api_key = (
        (req_data.get("apiKey") or "").strip()
        or (fb.get("apiKey") or "").strip()
        or os.environ.get("GEMINI_API_KEY")
        or dotenv.get("GEMINI_API_KEY")
        or ""
    )
    base_url = (
        (req_data.get("baseUrl") or "").strip()
        or (fb.get("baseUrl") or "").strip()
        or os.environ.get("GEMINI_BASE_URL")
        or dotenv.get("GEMINI_BASE_URL")
        or DEFAULT_GEMINI_BASE_URL
    ).rstrip("/")
    if not api_key:
        raise ValueError("未提供 Gemini API Key（请在前端配置或 .env 中填入）")
    return api_key, base_url


def _effective_image_enabled_models(provider_fallback, dotenv, image_settings):
    fal_models = list((provider_fallback.get("fal") or {}).get("enabledModels") or [])
    ali_models = list((provider_fallback.get("aliyun") or {}).get("enabledModels") or [])
    out = []
    seen = set()
    for m in fal_models + ali_models:
        clean = str(m or "").strip()
        low = clean.lower()
        if clean and low not in seen:
            seen.add(low)
            out.append(clean)
    return out


def _narration_provider_credentials(provider, req_data, dotenv, fallback_providers=None):
    providers = dict(fallback_providers or {})
    browser_config = req_data.get("narrationProviders")
    browser_config = browser_config.get(provider) if isinstance(browser_config, dict) else None
    if isinstance(browser_config, dict):
        providers[provider] = browser_config
    current = req_data if normalize_provider(req_data.get("provider")) == provider else {}
    api_key, base_url = resolve_provider_credentials(provider, current, dotenv, providers)
    if provider == "aliyun":
        settings = providers.get(provider) or {}
        base_url = current.get("dashscopeUrl") or settings.get("dashscopeUrl") or base_url
    return api_key, base_url


MEMBERS_KEY = "workbench_members_v1"
CATEGORIES_KEY = "workbench_categories_v1"
PROVIDER_CONFIG_KEYS = {
    "gemini": "workbench_gemini_config_v1",
    "deepseek": "workbench_deepseek_config_v1",
    "openai": "workbench_openai_config_v1",
    "aliyun": "workbench_aliyun_config_v1",
    "fal": "workbench_fal_config_v1",
    "agy_cli": "workbench_agy_cli_config_v1",
}
def store_members():
    members = state_store.get_collection(MEMBERS_KEY, [])
    return [m for m in members if isinstance(m, dict)] if isinstance(members, list) else []


def store_categories():
    cats = state_store.get_collection(CATEGORIES_KEY, [])
    return [c for c in cats if isinstance(c, dict)] if isinstance(cats, list) else []


def store_providers():
    return {name: state_store.get_collection(key, {}) or {} for name, key in PROVIDER_CONFIG_KEYS.items()}


# 「工具查看 → 分段配音 → 查看音色」里为各配音引擎选定的音色（由 store.js 的 setNarrationVoice 保存）
NARRATION_VOICES_KEY = "workbench_narration_voices_v1"


# 「工具查看 → 新闻简报 → 动画与音效」的设置（由 store.js 的 setBriefingMotion 保存），渲染新闻简报视频时带给模板
BRIEFING_MOTION_KEY = "workbench_briefing_motion_v1"
# 「工具查看 → 新闻简报 → 字体大小」（store.js 的 setBriefingType 保存），随动画设置一起带给模板
BRIEFING_TYPE_KEY = "workbench_briefing_type_v1"
BRIEFING_PREVIEW_DIR = os.path.join(runtime.PROJECT_ROOT, "remotion_studio", "out", "briefing-preview")


def store_briefing_motion():
    return agent_runtime.clean_briefing_settings(state_store.get_collection(BRIEFING_MOTION_KEY, {}),
                                                 state_store.get_collection(BRIEFING_TYPE_KEY, {}))


# 「工具查看 → AI 批量生图 → 生图设置」（store.js 的 setImageGenSettings 保存）
def store_library_check(task):
    """步骤绑定的往期查重项目库：按当前账号登记的项目解析路径，不信任请求里的路径。"""
    return agent_runtime.resolve_library_check(
        task, state_store.get_collection(agent_runtime.LIBRARY_PROJECTS_KEY, []) or [], runtime.PROJECT_ROOT)


IMAGE_GEN_SETTINGS_KEY = "workbench_image_gen_settings_v1"


def store_image_gen_settings():
    return agent_runtime.clean_image_gen_settings(state_store.get_collection(IMAGE_GEN_SETTINGS_KEY, {}))


def store_narration_voices():
    saved = state_store.get_collection(NARRATION_VOICES_KEY, {})
    return {engine: voice for engine, voice in (saved or {}).items()
            if engine in ("gemini", "qwen", "piper") and isinstance(voice, str) and voice.strip()} if isinstance(saved, dict) else {}
