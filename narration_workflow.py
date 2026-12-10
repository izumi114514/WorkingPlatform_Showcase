"""Build a narration track and frame-accurate timeline from scene audio."""

import hashlib
import json
import re
import shutil
import tempfile
import wave
from pathlib import Path

from whisper_runtime import audio_hash, subtitles_srt


CLIPS_DIR = "过程资料/分段配音"
SCENE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,47}\Z")


def _key(value):
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _read_json(path):
    with Path(path).open(encoding="utf-8-sig") as source:
        contents = source.read(512 * 1024 + 1)
    if len(contents) > 512 * 1024:
        raise ValueError("分镜或配音清单超过 512 KiB。")
    return json.loads(contents)


def _write_json(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _scene_list(data):
    scenes = data.get("scenes") if isinstance(data, dict) else None
    if not isinstance(scenes, list) or not 1 <= len(scenes) <= 64:
        raise ValueError("分镜 JSON 需要包含 scenes 数组，支持 1～64 段。")
    seen = set()
    normalized = []
    for index, scene in enumerate(scenes, 1):
        if not isinstance(scene, dict):
            raise ValueError(f"第 {index} 段必须是 JSON 对象。")
        scene_id = scene.get("scene_id")
        if not isinstance(scene_id, str) or not SCENE_ID.fullmatch(scene_id) or scene_id.casefold() in seen:
            raise ValueError(f"第 {index} 段的 scene_id 无效或重复，请使用英文、数字、短横线或下划线。")
        seen.add(scene_id.casefold())
        line = {}
        for field in ("display_text", "tts_text", "caption_text"):
            value = scene.get(field, scene.get("tts_text") if field == "caption_text" else None)
            if not isinstance(value, str) or not value.strip() or len(value) > 2000:
                raise ValueError(f"{scene_id} 的 {field} 必须是 1～2000 字的正文。")
            line[field] = value.strip()
        normalized.append({"scene_id": scene_id, **line})
    return normalized


def _wav_frames(source):
    """WAV 里实际的采样数。Qwen-TTS 等云端接口按流式写文件，头里的长度是占位的超大值
    （约 0x7FFFFFFF 字节），按头算会得到十几个小时；这里按实际读到的数据计数。"""
    frame_size = source.getnchannels() * source.getsampwidth()
    declared = source.getnframes()
    source.rewind()
    count = 0
    while count < declared:
        chunk = source.readframes(min(65536, declared - count))
        if not chunk:
            break
        count += len(chunk) // frame_size
    source.rewind()
    return count


def _wav_info(path):
    with wave.open(str(path), "rb") as source:
        if not 8000 <= source.getframerate() <= 192000:
            raise ValueError("WAV 为空或采样率不受支持。")
        frames = _wav_frames(source)
        if frames <= 0:
            raise ValueError("WAV 为空或采样率不受支持。")
        return (source.getnchannels(), source.getsampwidth(), source.getframerate()), frames


def _usable_clip(path):
    if path.is_symlink():
        return False
    try:
        _wav_info(path)
        return True
    except (OSError, ValueError, EOFError, wave.Error):
        return False


def synthesize_segments(storyboard_path, clip_dir, settings, synthesize, check_cancelled,
                        progress, previous_clip_dir=None, force_ids=()):
    scenes = _scene_list(_read_json(storyboard_path))
    scene_ids = {scene["scene_id"] for scene in scenes}
    if not isinstance(force_ids, (list, tuple)) or any(
        not isinstance(item, str) or item not in scene_ids for item in force_ids
    ):
        raise ValueError("force_scene_ids 必须填写分镜中已存在的 scene_id。")
    clip_dir = Path(clip_dir)
    clip_dir.mkdir(parents=True, exist_ok=True)
    records = []
    reused = 0
    for index, scene in enumerate(scenes, 1):
        check_cancelled()
        scene_id = scene["scene_id"]
        progress(f"分段配音 {index}/{len(scenes)} · {scene_id}")
        key = _key([settings, scene["tts_text"]])[:24]
        file = clip_dir / f"{scene_id}-{key}.wav"
        previous = previous_clip_dir / file.name if previous_clip_dir else None
        if scene_id not in force_ids and _usable_clip(file):
            reused += 1
        else:
            try:
                with tempfile.TemporaryDirectory(dir=clip_dir) as temp:
                    candidate = Path(temp) / "clip.wav"
                    if scene_id not in force_ids and previous and _usable_clip(previous):
                        shutil.copyfile(previous, candidate)
                        reused += 1
                    else:
                        synthesize(scene["tts_text"], candidate)
                    check_cancelled()
                    _wav_info(candidate)
                    candidate.replace(file)
            except (OSError, ValueError, RuntimeError, EOFError, wave.Error) as exc:
                raise ValueError(f"{scene_id} 配音失败：{exc}") from exc
        records.append({**scene, "clip": file.name, "audioSha256": audio_hash(file)})

    manifest = {"version": 1, "settings": settings, "scenes": records}
    name = f"配音片段-{_key(manifest)[:16]}.json"
    with tempfile.TemporaryDirectory(dir=clip_dir) as temp:
        staged = Path(temp) / name
        _write_json(staged, manifest)
        staged.replace(clip_dir / name)
    return {"ok": True, "manifestPath": f"{CLIPS_DIR}/{name}", "count": len(records), "reused": reused}


def build_timeline(manifest_path, resolve, *, fps, pause_ms, caption_mode, language,
                   align_clip, check_cancelled, progress):
    if type(fps) is not int or not 15 <= fps <= 60:
        raise ValueError("fps 必须是 15～60 的整数。")
    if type(pause_ms) is not int or not 0 <= pause_ms <= 2000:
        raise ValueError("pause_ms 必须是 0～2000 的整数。")
    if caption_mode not in ("whisper", "scene"):
        raise ValueError("caption_mode 必须是 whisper 或 scene。")
    manifest = _read_json(manifest_path)
    scenes = _scene_list(manifest)
    if manifest.get("version") != 1:
        raise ValueError("请选择「分段配音」生成的片段清单。")
    paths = []
    for scene, record in zip(scenes, manifest["scenes"]):
        name = record.get("clip")
        if not isinstance(name, str) or not re.fullmatch(re.escape(scene["scene_id"]) + r"-[0-9a-f]{24}\.wav", name):
            raise ValueError(f"{scene['scene_id']} 的片段文件名无效。")
        clip = Path(resolve(f"{CLIPS_DIR}/{name}"))
        if audio_hash(clip) != record.get("audioSha256"):
            raise ValueError(f"{scene['scene_id']} 的音频发生变化，请重新运行分段配音。")
        paths.append(clip)

    fmt, _ = _wav_info(paths[0])
    channels, width, rate = fmt
    pause_samples = (pause_ms * rate + 500) // 1000
    pad = b"\x80" if width == 1 else b"\0" * width
    silence = pad * channels * pause_samples
    sections, captions = [], []
    offset = 0

    def millis(samples):
        return (samples * 1000 + rate // 2) // rate

    # The filename ties together the exact input clips and the timeline settings.
    tag = _key([manifest, fps, pause_ms, caption_mode, language if caption_mode == "whisper" else ""])[:16]
    targets = {key: f"结果展示/配音-{tag}{suffix}" for key, suffix in {
        "audioPath": ".wav", "timelinePath": "-时间轴.json", "subtitlePath": ".srt",
    }.items()}
    output_paths = {key: Path(resolve(rel)) for key, rel in targets.items()}
    showcase = output_paths["audioPath"].parent
    showcase.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=showcase.parent / "过程资料") as temp:
        temp = Path(temp)
        audio = temp / "track.wav"
        with wave.open(str(audio), "wb") as out:
            out.setparams((channels, width, rate, 0, "NONE", "not compressed"))
            for index, (scene, path) in enumerate(zip(scenes, paths), 1):
                check_cancelled()
                scene_id = scene["scene_id"]
                progress(f"生成配音时间轴 {index}/{len(scenes)} · {scene_id}")
                actual_fmt, count = _wav_info(path)
                if actual_fmt != fmt:
                    raise ValueError(f"{scene_id} 的 WAV 格式与其他片段不一致，请用同一音色和模型重新配音。")
                if offset + count > rate * 1800:
                    raise ValueError("配音时间轴最长为 30 分钟。")
                begin, end = millis(offset), millis(offset + count)
                sections.append({
                    "scene_id": scene_id, "section": index, "text": scene["caption_text"],
                    "startSample": offset, "audioEndSample": offset + count,
                    "startMs": begin, "endMs": end, "needsReview": False,
                    "startFrame": (offset * fps + rate // 2) // rate,
                })
                with wave.open(str(path), "rb") as source:
                    remaining = count
                    while remaining:
                        check_cancelled()
                        chunk = source.readframes(min(65536, remaining))
                        if not chunk or len(chunk) % (width * channels):
                            raise ValueError(f"{scene_id} 的 WAV 数据不完整。")
                        remaining -= len(chunk) // (width * channels)
                        out.writeframesraw(chunk)
                offset += count
                if index < len(paths):
                    out.writeframesraw(silence)
                    offset += pause_samples
                try:
                    entries = (align_clip(path, scene["caption_text"], end - begin) if caption_mode == "whisper"
                               else [{"startMs": 0, "endMs": end - begin, "text": scene["caption_text"]}])
                except (OSError, ValueError, RuntimeError) as exc:
                    raise ValueError(f"{scene_id} 字幕对齐失败：{exc}") from exc
                if not entries:
                    raise ValueError(f"{scene_id} 无法生成可用字幕，请检查配音和稿件。")
                for item in entries:
                    start = begin + max(0, item["startMs"])
                    stop = min(end, begin + item["endMs"])
                    if stop > start:
                        captions.append({"startMs": start, "endMs": stop, "text": item["text"]})

        total_frames = (offset * fps + rate - 1) // rate
        for section, end_frame in zip(sections, [*(s["startFrame"] for s in sections[1:]), total_frames]):
            section["durationInFrames"] = end_frame - section["startFrame"]
            if section["durationInFrames"] < 1:
                raise ValueError(f"{section['scene_id']} 不足一帧，请检查音频片段或停顿设置。")
        if not captions:
            raise ValueError("未生成可用字幕。")
        data = {
            "audioFile": targets["audioPath"], "audioSha256": audio_hash(audio),
            "durationMs": millis(offset), "fps": fps, "sampleRate": rate, "totalSamples": offset,
            "totalFrames": total_frames, "sections": sections, "captions": captions,
            "captionSource": caption_mode, "language": language,
        }
        timeline, srt = temp / "track.json", temp / "track.srt"
        _write_json(timeline, data)
        srt.write_text(subtitles_srt(captions), encoding="utf-8")
        check_cancelled()
        for key, local in (("audioPath", audio), ("timelinePath", timeline), ("subtitlePath", srt)):
            local.replace(output_paths[key])
    return {"ok": True, **targets, "count": len(sections), "totalFrames": total_frames, "durationMs": data["durationMs"]}
