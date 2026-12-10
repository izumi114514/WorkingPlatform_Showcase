#!/usr/bin/env python3
"""生图工具：阿里云百炼 Qwen-Image / Z-Image / Wan-Image 批量与单张生图。

特性：
- 面向常规 AI 员工开放（generate_images），支持直接传 items 列表、单张 prompt 或 plan_file JSON；
- 单任务默认最多生成 15 张图，超出时在审批层拦截并提交负责人审批；
- 自动记录过程账本并按 (model, prompt, size, negative_prompt, seed, prompt_extend) 复用缓存，重跑/续跑不重复扣费。
"""

import datetime
import hashlib
import json
import os
import re
import shutil
import time
from contextlib import contextmanager

import dashscope_image
import fal_image
from agent.execution import _execution, check_execution_cancelled
from agent.sandbox import PROCESS_DIR, SHOWCASE_DIR, _sanitize_image_stem, resolve_sandbox_path

MAX_IMAGES_PER_TASK_DEFAULT = 15
MAX_IMAGES_HARD_CAP = 60
IMAGE_LEDGER_REL = f"{PROCESS_DIR}/image_gen_ledger.json"
SUPPORTED_IMAGE_MODEL_RE = re.compile(
    r"^(?:qwen[\w.-]*image[\w.-]*|z-image[\w.-]*|wan[\w.-]*image[\w.-]*|[\w.-]+/[\w./-]+)$",
    re.I,
)
ALLOWED_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")


@contextmanager
def _image_tools(credentials, progress, previous_dir=None, enabled_models=None, image_settings=None):
    prior = getattr(_execution, "image_gen", None)
    _execution.image_gen = (
        credentials,
        progress or (lambda _stage: None),
        str(previous_dir or ""),
        list(enabled_models or ()),
        clean_image_gen_settings(image_settings),
    )
    try:
        yield
    finally:
        _execution.image_gen = prior


def clean_image_gen_settings(raw):
    """清洗账号保存的生图设置：仅保留合法的优先模型与次优先模型。"""
    if not isinstance(raw, dict):
        return {"primaryModel": "", "secondaryModel": ""}
    def _clean(val):
        text = str(val or "").strip()
        return text if text and len(text) <= 100 and SUPPORTED_IMAGE_MODEL_RE.fullmatch(text) else ""
    primary = _clean(raw.get("primaryModel"))
    secondary = _clean(raw.get("secondaryModel"))
    if primary and secondary and primary.lower() == secondary.lower():
        secondary = ""
    return {"primaryModel": primary, "secondaryModel": secondary}


def _previous_generated_images(task, member, outputs_dir, current_folder):
    """查找同一任务/步骤最近一次执行目录（含生图账本），供重试或审批续跑复用已生成图片。"""
    if not outputs_dir or not isinstance(task, dict) or not task.get("id"):
        return ""
    for log in reversed(task.get("executionLogs") or []):
        folder = log.get("folderName") if isinstance(log, dict) else ""
        if not folder or folder == current_folder or log.get("status") not in ("completed", "failed", "awaiting_approval"):
            continue
        if task.get("isGroup") and log.get("groupStepId") != task.get("groupStepId"):
            continue
        try:
            if folder != os.path.basename(folder) or "\\" in folder or folder in (".", ".."):
                continue
            _, previous = resolve_sandbox_path(outputs_dir, folder)
            _, ledger_path = resolve_sandbox_path(previous, IMAGE_LEDGER_REL)
            if not os.path.isfile(ledger_path):
                continue
            _, meta_path = resolve_sandbox_path(previous, f"{PROCESS_DIR}/meta.json")
            if os.path.isfile(meta_path):
                with open(meta_path, encoding="utf-8") as source:
                    meta = json.load(source)
                if (meta.get("taskId"), meta.get("memberId"), meta.get("groupStepId", "")) != (
                    task["id"], (member or {}).get("id", ""), task.get("groupStepId", ""),
                ):
                    continue
            return previous
        except (OSError, ValueError, AttributeError):
            continue
    return ""


def resolve_image_model_chain(requested_model="", enabled_models=None, image_settings=None):
    """返回 (主用生图模型, 次优先兜底模型)。
    - AI 显式指定 model 时以该模型为准，不擅自切到别的模型；
    - 未指定时优先按用户在「生图设置」里选的 primaryModel → secondaryModel，
      若主模型未启用则自动落到次优先模型，均未配置时沿用内置顺序。
    """
    req = str(requested_model or "").strip()
    if req:
        if not SUPPORTED_IMAGE_MODEL_RE.fullmatch(req):
            raise ValueError(
                f"模型「{req}」不是受支持的生图模型（支持 fal/z-image-turbo / qwen-image-3.0 / qwen-image-* / z-image-turbo / wan*-image 等）。"
            )
        return req, ""

    candidates = [
        str(m or "").strip()
        for m in (enabled_models or ())
        if SUPPORTED_IMAGE_MODEL_RE.fullmatch(str(m or "").strip())
    ]

    def _match_enabled(target):
        if not target:
            return ""
        if not candidates:
            return target
        low = target.lower()
        for cand in candidates:
            if cand.lower() == low:
                return cand
        return ""

    cfg = clean_image_gen_settings(image_settings)
    active_primary = _match_enabled(cfg["primaryModel"])
    active_secondary = _match_enabled(cfg["secondaryModel"])

    ordered = []
    def _push(name):
        if name and all(x.lower() != name.lower() for x in ordered):
            ordered.append(name)

    _push(active_primary)
    _push(active_secondary)
    for preferred in (dashscope_image.DEFAULT_MODEL, "qwen-image-3.0-pro", "z-image-turbo"):
        _push(_match_enabled(preferred))
    for cand in candidates:
        _push(cand)

    primary = ordered[0] if ordered else dashscope_image.DEFAULT_MODEL
    fallback = active_secondary if (active_secondary and active_secondary.lower() != primary.lower()) else ""
    return primary, fallback


def resolve_default_image_model(requested_model="", enabled_models=None, image_settings=None):
    return resolve_image_model_chain(requested_model, enabled_models=enabled_models, image_settings=image_settings)[0]


def _provider_for_model(model_name):
    return "fal" if fal_image.is_fal_model(model_name) else "aliyun"


def _default_prompt_extend_for(model_name):
    low = str(model_name or "").strip().lower()
    return not (low.startswith("z-image") or fal_image.is_fal_model(low))


def _load_ledger(root_dir):
    if not root_dir:
        return {"billedCount": 0, "billedFailedCount": 0, "entries": []}
    try:
        _, abs_path = resolve_sandbox_path(root_dir, IMAGE_LEDGER_REL)
        if not os.path.isfile(abs_path):
            return {"billedCount": 0, "billedFailedCount": 0, "entries": []}
        with open(abs_path, encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            return {"billedCount": 0, "billedFailedCount": 0, "entries": []}
        entries = data.get("entries") if isinstance(data.get("entries"), list) else []
        billed = int(data.get("billedCount") or 0)
        billed_failed = int(data.get("billedFailedCount") or 0)
        return {"billedCount": max(0, billed), "billedFailedCount": max(0, billed_failed), "entries": entries}
    except (OSError, ValueError, TypeError):
        return {"billedCount": 0, "billedFailedCount": 0, "entries": []}


def _save_ledger(sandbox_root, ledger):
    _, abs_path = resolve_sandbox_path(sandbox_root, IMAGE_LEDGER_REL)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)
    with open(abs_path, "w", encoding="utf-8") as fh:
        json.dump(ledger, fh, ensure_ascii=False, indent=2)


def _item_cache_key(model, prompt, size, negative_prompt, seed, prompt_extend):
    norm_model = str(model or "").strip().lower()
    norm_prompt = str(prompt or "").replace("\r\n", "\n").strip()
    norm_neg = str(negative_prompt or "").replace("\r\n", "\n").strip()
    payload = json.dumps(
        [norm_model, norm_prompt, size, norm_neg, seed, bool(prompt_extend)],
        ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _build_cache_indexes(sandbox_root, previous_dir=""):
    """构建精确参数缓存索引（cacheKey / fallbackCacheKey -> abs_file）。
    严格按 (model, prompt, size, negative_prompt, seed, prompt_extend) 匹配：
    - 相同参数重试/续跑自动复用不重复扣费；
    - 修改了 Prompt 或参数时即使同模型同文件名也会重新生成，避免误返回旧图；
    - 已扣费但下载失败的账本记录不进入缓存。
    """
    key_index = {}
    for base_dir in (previous_dir, sandbox_root):
        if not base_dir:
            continue
        ledger = _load_ledger(base_dir)
        for entry in ledger.get("entries") or []:
            if not isinstance(entry, dict):
                continue
            if entry.get("status") == "download_failed" or entry.get("saved") is False:
                continue
            key = str(entry.get("cacheKey") or "").strip()
            fb_key = str(entry.get("fallbackCacheKey") or "").strip()
            rel = str(entry.get("path") or "").strip().replace("\\", "/")
            if not rel:
                continue
            try:
                _, abs_file = resolve_sandbox_path(base_dir, rel)
            except ValueError:
                continue
            if os.path.isfile(abs_file) and os.path.getsize(abs_file) >= 128:
                if key:
                    key_index[key] = abs_file
                if fb_key:
                    key_index[fb_key] = abs_file
    return key_index, {}


def _lookup_reusable_image(item, model, key_index, path_index=None):
    src = key_index.get(item["cache_key"])
    if src and os.path.isfile(src):
        return src
    return ""


def _is_fatal_auth_error(error_text):
    text = str(error_text or "")
    return any(
        tok in text
        for tok in (
            "InvalidApiKey",
            "缺少阿里云 API Key",
            "缺少 fal.ai API Key",
            "请从工作台本地服务执行云端生图工具",
            "返回 401",
            "返回 402",
        )
    )


def _is_fatal_account_error(error_text):
    text = str(error_text or "")
    fatal_tokens = (
        "Arrearage",
        "InvalidApiKey",
        "Endpoint.AccessDenied",
        "Unpurchased",
        "缺少阿里云 API Key",
        "缺少 fal.ai API Key",
        "请从工作台本地服务执行云端生图工具",
        "返回 401",
        "返回 402",
        "返回 403",
    )
    return any(tok in text for tok in fatal_tokens)


def _normalize_output_dir(raw_dir):
    text = str(raw_dir or "").strip().replace("\\", "/").strip("/")
    if not text:
        return SHOWCASE_DIR
    return text


def _normalize_item_filename(raw_name, index):
    text = str(raw_name or "").strip().replace("\\", "/")
    if not text:
        return f"配图_{index:02d}.png"
    # 允许带相对子路径（由 resolve_sandbox_path 拦截越界），只做末尾扩展名兜底
    parent, base = os.path.split(text)
    stem, ext = os.path.splitext(base)
    safe_stem = _sanitize_image_stem(stem) if stem else f"配图_{index:02d}"
    ext_low = ext.lower()
    if ext_low not in ALLOWED_IMAGE_EXTS:
        ext_low = ".png"
    clean_base = f"{safe_stem}{ext_low}"
    return f"{parent}/{clean_base}" if parent else clean_base


def parse_image_generation_request(args, sandbox_root, enabled_models=None, image_settings=None):
    """解析并校验生图请求（支持 items / plan_file / 单条 prompt），返回标准化任务列表。"""
    if not isinstance(args, dict):
        args = {}
    ctx = getattr(_execution, "image_gen", None)
    if enabled_models is None and ctx:
        enabled_models = ctx[3]
    if image_settings is None and ctx and len(ctx) >= 5:
        image_settings = ctx[4]
    model, fallback_model = resolve_image_model_chain(
        args.get("model"), enabled_models=enabled_models, image_settings=image_settings
    )
    default_size = dashscope_image.normalize_size(args.get("size") or "")
    default_negative = str(args.get("negative_prompt") or "").strip()
    explicit_prompt_extend = args.get("prompt_extend") is not None
    # z-image-* 开启 prompt_extend 单张翻倍（0.1 -> 0.2 元），默认关闭；其他模型保持默认开启
    prompt_extend = bool(args.get("prompt_extend")) if explicit_prompt_extend else _default_prompt_extend_for(model)
    watermark = bool(args.get("watermark") or False)
    force_regenerate = bool(args.get("force_regenerate") or False)

    out_dir_raw = _normalize_output_dir(args.get("output_dir"))
    out_dir_rel, _ = resolve_sandbox_path(sandbox_root, out_dir_raw)

    raw_items = None
    plan_file = str(args.get("plan_file") or "").strip()
    if plan_file:
        _, abs_plan = resolve_sandbox_path(sandbox_root, plan_file)
        if not os.path.isfile(abs_plan):
            raise ValueError(f"找不到配图计划文件：{plan_file}")
        if os.path.getsize(abs_plan) > 2 * 1024 * 1024:
            raise ValueError("配图计划文件过大（超过 2MB）。")
        with open(abs_plan, encoding="utf-8-sig") as fh:
            parsed_plan = json.load(fh)
        if isinstance(parsed_plan, list):
            raw_items = parsed_plan
        elif isinstance(parsed_plan, dict):
            raw_items = parsed_plan.get("items") or parsed_plan.get("images") or parsed_plan.get("scenes")
        if not isinstance(raw_items, list):
            raise ValueError("配图计划 JSON 必须是数组，或包含 items / images 数组字段。")
    elif isinstance(args.get("items"), list):
        raw_items = args.get("items")
    elif str(args.get("prompt") or "").strip():
        raw_items = [{
            "prompt": args.get("prompt"),
            "filename": args.get("filename") or "",
            "size": args.get("size") or "",
            "negative_prompt": args.get("negative_prompt") or "",
            "seed": args.get("seed"),
        }]

    if not raw_items:
        raise ValueError("请提供要生成的图片列表 items、单张描述 prompt，或配图计划文件 plan_file。")
    if len(raw_items) > MAX_IMAGES_HARD_CAP:
        raise ValueError(f"单次请求图片数量（{len(raw_items)} 张）超过安全上限 {MAX_IMAGES_HARD_CAP} 张。")

    normalized = []
    seen_targets = set()
    for idx, entry in enumerate(raw_items, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"第 {idx} 项配图参数格式无效，应为对象。")
        prompt = str(entry.get("prompt") or entry.get("description") or "").strip()
        if not prompt:
            raise ValueError(f"第 {idx} 张图片缺少画面描述 prompt。")
        raw_fname = entry.get("filename") or entry.get("file") or entry.get("name") or ""
        if not raw_fname and entry.get("scene_id"):
            raw_fname = f"{entry.get('scene_id')}.png"
        fname = _normalize_item_filename(raw_fname, idx)
        # 如果 filename 已经以 结果展示/ 或 过程资料/ 开头，直接作为沙盒相对路径，否则拼在 out_dir_rel 下
        if fname.startswith((f"{SHOWCASE_DIR}/", f"{PROCESS_DIR}/")):
            candidate_rel = fname
        else:
            candidate_rel = f"{out_dir_rel}/{fname}"
        target_rel, target_abs = resolve_sandbox_path(sandbox_root, candidate_rel)
        if target_rel in seen_targets:
            root_no_ext, ext = os.path.splitext(target_rel)
            target_rel = f"{root_no_ext}_{idx}{ext}"
            target_rel, target_abs = resolve_sandbox_path(sandbox_root, target_rel)
        seen_targets.add(target_rel)

        item_size = dashscope_image.normalize_size(entry.get("size") or "") or default_size
        item_neg = str(entry.get("negative_prompt") if entry.get("negative_prompt") is not None else default_negative).strip()
        item_seed = entry.get("seed")
        if item_seed is not None and not isinstance(item_seed, bool):
            try:
                item_seed = int(item_seed)
            except (TypeError, ValueError):
                raise ValueError(f"第 {idx} 张图片的 seed 必须是整数。") from None
            if not 0 <= item_seed <= 2147483647:
                raise ValueError(f"第 {idx} 张图片的 seed 超出范围（0~2147483647）。")
        else:
            item_seed = None

        cache_key = _item_cache_key(model, prompt, item_size, item_neg, item_seed, prompt_extend)
        normalized.append({
            "index": idx,
            "scene_id": str(entry.get("scene_id") or "").strip(),
            "prompt": prompt,
            "size": item_size,
            "negative_prompt": item_neg,
            "seed": item_seed,
            "target_rel": target_rel,
            "target_abs": target_abs,
            "cache_key": cache_key,
        })

    return {
        "model": model,
        "fallback_model": fallback_model,
        "prompt_extend": prompt_extend,
        "explicit_prompt_extend": explicit_prompt_extend,
        "watermark": watermark,
        "force_regenerate": force_regenerate,
        "output_dir": out_dir_rel,
        "items": normalized,
    }


def _check_raw_paths_sandbox(args, sandbox_root):
    """在解析完整参数前优先拦截明显的沙盒越界路径，确保返回 outsideSandbox=True 审批。"""
    if not isinstance(args, dict):
        return None
    check_list = []
    if args.get("output_dir"):
        check_list.append(("输出目录", str(args.get("output_dir"))))
    if args.get("plan_file"):
        check_list.append(("配图计划文件", str(args.get("plan_file"))))
    if args.get("filename"):
        check_list.append(("图片文件名", str(args.get("filename"))))
    if isinstance(args.get("items"), list):
        for entry in args.get("items"):
            if isinstance(entry, dict) and entry.get("filename"):
                check_list.append(("图片路径", str(entry.get("filename"))))
    for label, raw in check_list:
        try:
            resolve_sandbox_path(sandbox_root, raw)
        except ValueError as exc:
            return {
                "title": f"申请沙盒外图片路径访问（{raw[:48]}）",
                "reason": f"{label}触发沙盒拦截：{exc}（触碰项目沙盒红线，必须经负责人审批）",
                "scope": raw[:80] or "沙盒外路径",
                "outsideSandbox": True,
                "proposedAction": "请负责人确认是否确有必要操作沙盒外路径；建议将图片输出限定在当前任务产出目录内。",
            }
    return None


def check_image_generation_approval(args, sandbox_root, workspace_dir, folder_name, approval_granted):
    """生图工具审批拦截：
    1. 越界路径直接按沙盒红线拦截；
    2. 单任务累计需新生成的图片数超过 15 张且尚未获批时，暂停并提交负责人审批。
    """
    sandbox_block = _check_raw_paths_sandbox(args, sandbox_root)
    if sandbox_block:
        return sandbox_block

    if approval_granted:
        return None

    try:
        parsed = parse_image_generation_request(args, sandbox_root)
    except (OSError, ValueError):
        # 参数格式错误交由工具执行阶段直接返回可读报错给模型修正，不弹审批
        return None

    ctx = getattr(_execution, "image_gen", None)
    previous_dir = ctx[2] if ctx else ""
    ledger = _load_ledger(sandbox_root)
    key_index, path_index = ({}, {}) if parsed["force_regenerate"] else _build_cache_indexes(sandbox_root, previous_dir)

    new_calls = 0
    for item in parsed["items"]:
        if not _lookup_reusable_image(item, parsed["model"], key_index, path_index):
            new_calls += 1

    already_billed = ledger["billedCount"]
    projected_total = already_billed + new_calls
    if projected_total > MAX_IMAGES_PER_TASK_DEFAULT:
        return {
            "title": f"申请超额生成图片（预计共 {projected_total} 张，超过单任务 {MAX_IMAGES_PER_TASK_DEFAULT} 张上限）",
            "reason": (
                f"单任务默认最多允许生成 {MAX_IMAGES_PER_TASK_DEFAULT} 张图片；"
                f"当前任务已生成 {already_billed} 张，本次需新生成 {new_calls} 张（合计 {projected_total} 张），"
                f"超出上限需负责人确认后再继续扣费生成。"
            ),
            "scope": f"workspaces/{workspace_dir}/outputs/{folder_name} 预计生成 {projected_total} 张图片（模型 {parsed['model']}）",
            "outsideSandbox": False,
            "proposedAction": f"批准后将放行本次任务生成图片（合计 {projected_total} 张，已生成或可复用的图片不会重复扣费）并继续完成交付。",
        }
    return None


def tool_generate_images(args, sandbox_root):
    """调用阿里云百炼多模态生图，支持单张与批量出图，自动缓存复用、主次模型兜底并登记任务生图账本。"""
    try:
        ctx = getattr(_execution, "image_gen", None)
        if ctx and len(ctx) >= 5:
            credentials, progress, previous_dir, enabled_models, image_settings = ctx[:5]
        elif ctx:
            credentials, progress, previous_dir, enabled_models = ctx[:4]
            image_settings = None
        else:
            credentials, progress, previous_dir, enabled_models, image_settings = (None, lambda _s: None, "", [], None)
        parsed = parse_image_generation_request(
            args, sandbox_root, enabled_models=enabled_models, image_settings=image_settings
        )
        model = parsed["model"]
        fallback_model = parsed.get("fallback_model") or ""
        items = parsed["items"]

        ledger = _load_ledger(sandbox_root)
        key_index, path_index = ({}, {}) if parsed["force_regenerate"] else _build_cache_indexes(sandbox_root, previous_dir)

        new_needed = sum(1 for item in items if not _lookup_reusable_image(item, model, key_index, path_index))
        if ledger["billedCount"] + new_needed > MAX_IMAGES_HARD_CAP:
            return {
                "ok": False,
                "error": (
                    f"单任务累计生图数量（{ledger['billedCount'] + new_needed} 张）超过安全上限 "
                    f"{MAX_IMAGES_HARD_CAP} 张，请精简配图清单后重试。"
                ),
            }

        connections = {}
        results = []
        failures = []
        generated_count = 0
        reused_count = 0
        fallback_count = 0
        billed_failed_count = 0
        ledger_dirty = False
        total = len(items)

        def _invoke_model(target_model, item_obj, out_path, use_prompt_extend):
            provider_key = _provider_for_model(target_model)
            if provider_key not in connections:
                connections[provider_key] = credentials(provider_key)
            api_key, base_url = connections[provider_key]
            if provider_key == "fal":
                return fal_image.generate(
                    prompt=item_obj["prompt"],
                    output_path=out_path,
                    api_key=api_key,
                    base_url=base_url,
                    model=target_model,
                    size=item_obj["size"],
                    negative_prompt=item_obj["negative_prompt"],
                    prompt_extend=use_prompt_extend,
                    watermark=parsed["watermark"],
                    seed=item_obj["seed"],
                )
            return dashscope_image.generate(
                prompt=item_obj["prompt"],
                output_path=out_path,
                api_key=api_key,
                base_url=base_url,
                model=target_model,
                size=item_obj["size"],
                negative_prompt=item_obj["negative_prompt"],
                prompt_extend=use_prompt_extend,
                watermark=parsed["watermark"],
                seed=item_obj["seed"],
            )

        def _record_billed_failure(item_obj, failed_model, failed_cache_key, exc_obj, started_ts, fb_from=""):
            nonlocal billed_failed_count, ledger_dirty
            billed_failed_count += 1
            ledger["billedCount"] += 1
            ledger["billedFailedCount"] = int(ledger.get("billedFailedCount") or 0) + 1
            ledger_dirty = True
            rec = {
                "status": "download_failed",
                "billed": True,
                "saved": False,
                "cacheKey": failed_cache_key,
                "path": item_obj["target_rel"],
                "model": failed_model,
                "size": item_obj["size"],
                "sceneId": item_obj["scene_id"],
                "requestId": str(getattr(exc_obj, "request_id", "") or ""),
                "error": str(exc_obj)[:300],
                "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "durationMs": int((time.time() - started_ts) * 1000),
            }
            if fb_from:
                rec["fallbackFrom"] = fb_from
            ledger["entries"].append(rec)

        try:
            for item in items:
                check_execution_cancelled()
                target_rel = item["target_rel"]
                target_abs = item["target_abs"]
                cache_key = item["cache_key"]
                os.makedirs(os.path.dirname(target_abs), exist_ok=True)

                cached_src = _lookup_reusable_image(item, model, key_index, path_index)
                if cached_src and os.path.isfile(cached_src):
                    if os.path.abspath(cached_src) != os.path.abspath(target_abs):
                        shutil.copy2(cached_src, target_abs)
                    size_bytes = os.path.getsize(target_abs)
                    reused_count += 1
                    results.append({
                        "index": item["index"],
                        "scene_id": item["scene_id"],
                        "path": target_rel,
                        "bytes": size_bytes,
                        "reused": True,
                        "model": model,
                        "size": item["size"],
                    })
                    continue

                actual_model = model
                fallback_from = ""
                started = time.time()
                item_billed_on_error = False
                try:
                    if not credentials:
                        raise ValueError("请从工作台本地服务执行云端生图工具。")

                    progress(f"正在生成配图（{item['index']}/{total}）：{os.path.basename(target_rel)}…")
                    started = time.time()
                    try:
                        info = _invoke_model(model, item, target_abs, parsed["prompt_extend"])
                    except (OSError, ValueError, RuntimeError) as primary_exc:
                        if getattr(primary_exc, "billed", False):
                            _record_billed_failure(item, model, cache_key, primary_exc, started)
                            item_billed_on_error = True
                            # 主模型已成功生成并计费，仅下载/落盘失败，不自动切次优先模型避免二次扣费
                            raise
                        primary_err = str(primary_exc)
                        same_provider = bool(fallback_model) and (
                            _provider_for_model(fallback_model) == _provider_for_model(model)
                        )
                        if not fallback_model or (same_provider and _is_fatal_auth_error(primary_err)):
                            raise
                        progress(
                            f"优先模型 {model} 失败，改用次优先模型 {fallback_model}（{item['index']}/{total}）…"
                        )
                        fb_prompt_extend = (
                            parsed["prompt_extend"]
                            if parsed.get("explicit_prompt_extend")
                            else _default_prompt_extend_for(fallback_model)
                        )
                        fb_started = time.time()
                        try:
                            info = _invoke_model(fallback_model, item, target_abs, fb_prompt_extend)
                            actual_model = fallback_model
                            fallback_from = model
                            fallback_count += 1
                        except (OSError, ValueError, RuntimeError) as fb_exc:
                            if getattr(fb_exc, "billed", False):
                                fb_key = _item_cache_key(
                                    fallback_model, item["prompt"], item["size"],
                                    item["negative_prompt"], item["seed"], fb_prompt_extend,
                                )
                                _record_billed_failure(
                                    item, fallback_model, fb_key, fb_exc, fb_started, fb_from=model
                                )
                                item_billed_on_error = True
                            raise ValueError(
                                f"优先模型 {model} 失败（{primary_err}）；次优先模型 {fallback_model} 同样失败（{fb_exc}）"
                            ) from None
                except (OSError, ValueError, RuntimeError) as exc:
                    err_text = str(exc)
                    failure_item = {
                        "index": item["index"],
                        "scene_id": item["scene_id"],
                        "path": target_rel,
                        "error": err_text,
                    }
                    if item_billed_on_error:
                        failure_item["billed"] = True
                    failures.append(failure_item)
                    if _is_fatal_account_error(err_text):
                        break
                    continue

                generated_count += 1
                ledger["billedCount"] += 1
                ledger_dirty = True
                actual_cache_key = (
                    cache_key
                    if actual_model == model
                    else _item_cache_key(
                        actual_model, item["prompt"], item["size"], item["negative_prompt"], item["seed"],
                        parsed["prompt_extend"] if parsed.get("explicit_prompt_extend") else _default_prompt_extend_for(actual_model),
                    )
                )
                entry_record = {
                    "status": "ok",
                    "billed": True,
                    "saved": True,
                    "cacheKey": actual_cache_key,
                    "path": target_rel,
                    "model": actual_model,
                    "size": item["size"],
                    "bytes": info["bytes"],
                    "sceneId": item["scene_id"],
                    "requestId": str(info.get("request_id") or ""),
                    "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "durationMs": int((time.time() - started) * 1000),
                }
                if fallback_from:
                    entry_record["fallbackFrom"] = fallback_from
                    entry_record["fallbackCacheKey"] = cache_key
                ledger["entries"].append(entry_record)
                key_index[actual_cache_key] = target_abs
                if fallback_from:
                    key_index[cache_key] = target_abs
                item_res = {
                    "index": item["index"],
                    "scene_id": item["scene_id"],
                    "path": target_rel,
                    "bytes": info["bytes"],
                    "reused": False,
                    "model": actual_model,
                    "size": item["size"],
                }
                if fallback_from:
                    item_res["fallbackFrom"] = fallback_from
                results.append(item_res)
        finally:
            if ledger_dirty:
                _save_ledger(sandbox_root, ledger)

        if failures:
            failed_desc = "；".join(
                f"第 {f['index']} 张 {os.path.basename(f['path'])}：{f['error']}" for f in failures
            )
            succeeded_paths = [r["path"] for r in results]
            if results:
                keep_names = "、".join(os.path.basename(p) for p in succeeded_paths)
                err_msg = (
                    f"本次 {total} 张中已成功落盘 {len(results)} 张（新生成 {generated_count}，复用 {reused_count}），"
                    f"失败 {len(failures)} 张：{failed_desc}。"
                    f"已成功的文件（{keep_names}）已在硬盘中，提示词与参数不变时会自动复用，切勿重复生成，请仅调整并补画失败的 {len(failures)} 张。"
                )
            else:
                err_msg = failed_desc
            return {
                "ok": False,
                "partial": bool(results),
                "model": model,
                "fallbackModel": fallback_model,
                "fallbackCount": fallback_count,
                "count": len(results),
                "generated": generated_count,
                "reused": reused_count,
                "failedCount": len(failures),
                "billedFailedCount": billed_failed_count,
                "totalBilledInTask": ledger["billedCount"],
                "totalBilledFailedInTask": ledger["billedFailedCount"],
                "limitPerTask": MAX_IMAGES_PER_TASK_DEFAULT,
                "files": succeeded_paths,
                "items": results,
                "failedItems": failures,
                "error": err_msg,
            }

        fb_note = f"，其中 {fallback_count} 张已由次优先模型 {fallback_model} 兜底完成" if fallback_count else ""
        return {
            "ok": True,
            "model": model,
            "fallbackModel": fallback_model,
            "fallbackCount": fallback_count,
            "count": len(results),
            "generated": generated_count,
            "reused": reused_count,
            "billedFailedCount": billed_failed_count,
            "totalBilledInTask": ledger["billedCount"],
            "totalBilledFailedInTask": ledger["billedFailedCount"],
            "limitPerTask": MAX_IMAGES_PER_TASK_DEFAULT,
            "files": [r["path"] for r in results],
            "items": results,
            "message": (
                f"已完成 {len(results)} 张配图（新生成 {generated_count} 张，复用缓存 {reused_count} 张，"
                f"优先模型 {model}{fb_note}，本任务累计计费 {ledger['billedCount']} 次）"
            ),
        }
    except (OSError, ValueError, RuntimeError) as exc:
        return {"ok": False, "error": str(exc)}
