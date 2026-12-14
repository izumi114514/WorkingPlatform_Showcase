"""任务产出归属、空间统计和确认清理。"""

from pathlib import Path
import json
import os

import store_ops
import task_storage
from backend import runtime
from backend.workspace import paths as output_paths
from backend.execution import job_queue


def _output_folder_owners(workspaces):
    """Discover old runs even when their execution log has been trimmed."""
    root = Path(workspaces).resolve()
    if not root.is_dir():
        return {}
    owners = {}
    for workspace in root.iterdir():
        outputs = workspace / "outputs"
        if not outputs.is_dir() or outputs.resolve() != outputs:
            continue
        for folder in outputs.iterdir():
            if not folder.is_dir() or folder.resolve() != folder:
                continue
            for meta in (folder / "过程资料" / "meta.json", folder / "meta.json"):
                if not meta.is_file() or meta.resolve() != meta:
                    continue
                try:
                    with meta.open(encoding="utf-8-sig") as handle:
                        data = json.load(handle)
                except (OSError, ValueError):
                    continue
                if isinstance(data, dict) and isinstance(data.get("taskId"), str) and data["taskId"]:
                    owners[(workspace.name, folder.name)] = data["taskId"]
                    break
    return owners


def _task_output_locations(plan, workspaces, jobs):
    known = {}
    for job in jobs:
        pair = (job.get("workspaceDir"), job.get("folderName"))
        if all(isinstance(part, str) and part for part in pair):
            known.setdefault(job.get("taskId"), set()).add(pair)

    def folder_key(pair):
        return tuple(os.path.normcase(part) for part in pair)

    disk_owners = _output_folder_owners(workspaces)
    owners_by_key = {folder_key(pair): task_id for pair, task_id in disk_owners.items()}
    claimed = {}
    for task in plan:
        task_folders = known.setdefault(task["id"], set())
        task_folders.update(tuple(pair) for pair in task["folders"])
        for pair in task_folders:
            claimed.setdefault(folder_key(pair), set()).add(task["id"])
    for pair, task_id in disk_owners.items():
        known.setdefault(task_id, set()).add(pair)

    locations = {}
    for task in plan:
        if not task["selected"]:
            continue
        task_id = task["id"]
        owned = []
        for pair in sorted(known.get(task_id, ())):
            key = folder_key(pair)
            if owners_by_key.get(key, task_id) == task_id:
                owned.append((pair, not (claimed.get(key, set()) - {task_id})))
        locations[task_id] = owned
    return locations


def _purge_confirmed_task_outputs(plan, workspaces, jobs, confirmed_count):
    updates, failures, removed = [], [], 0
    targets = [task for task in plan if task["selected"]]
    skipped = confirmed_count - len(targets)
    if not targets:
        return {"updates": updates, "failures": failures, "foldersRemoved": removed, "skipped": skipped}

    active = {job.get("taskId") for job in jobs if job.get("status") in ("pending", "running", "cancelling")}
    locations = _task_output_locations(plan, workspaces, jobs)

    for task in targets:
        task_id = task["id"]
        if task_id in active:
            failures.append({"title": task["title"], "message": "仍有任务在执行或取消中，请稍后重试。"})
            continue
        failed = []
        for pair, unambiguous in locations[task_id]:
            if not unambiguous:
                failed.append(pair)
                failures.append({"title": task["title"], "message": "有产出目录关联多个任务，未清理该目录。"})
                continue
            try:
                if output_paths._delete_run_output(workspaces, *pair):
                    removed += 1
            except (OSError, ValueError) as exc:
                failed.append(pair)
                failures.append({"title": task["title"], "message": str(exc)})
        updates.append({"id": task_id, "failed": failed})
    return {"updates": updates, "failures": failures, "foldersRemoved": removed, "skipped": skipped}


def task_space_usage(section):
    plan = store_ops.task_space_plan(section, runtime._now_ms())
    targets = [task for task in plan if task["selected"]]
    if not targets:
        return []
    job_queue._ensure_runtime_initialized()
    with runtime.RUNTIME_LOCK:
        jobs = [job.copy() for job in runtime._jobs_store.values() if runtime._job_is_mine(job)]
    workspaces = runtime.ws_root()
    locations = _task_output_locations(plan, workspaces, jobs)
    rows = []
    for task in targets:
        paths = {}
        missing_measurements = False
        for pair, unambiguous in locations[task["id"]]:
            if not unambiguous:
                missing_measurements = True
                continue
            try:
                path = output_paths._run_output_path(workspaces, *pair)
            except (ValueError, OSError):
                missing_measurements = True
            else:
                paths[os.path.normcase(path)] = path
        size = task_storage.measure_folders(paths.values())
        rows.append({"title": task["title"], "timestamp": task["timestamp"], "priority": task["priority"],
                     **size, "partial": size["partial"] or missing_measurements})
    return sorted(rows, key=lambda row: (-row["bytes"], -row["timestamp"]))


def clear_deleted_task_outputs(selection, section="deleted"):
    job_queue._ensure_runtime_initialized()
    with runtime.JOB_START_LOCK:
        with runtime.RUNTIME_LOCK:
            jobs = [job.copy() for job in runtime._jobs_store.values() if runtime._job_is_mine(job)]
        result = store_ops.clear_deleted_outputs(
            selection, lambda plan: _purge_confirmed_task_outputs(plan, runtime.ws_root(), jobs, len(selection)), runtime._now_ms(),
            section=section,
        )
        cleared = set(result.pop("clearedIds", []))
        with runtime.RUNTIME_LOCK:
            changed = False
            for job in runtime._jobs_store.values():
                if job.get("taskId") in cleared and job.get("result") is not None and runtime._job_is_mine(job):
                    job["result"] = None
                    job["reconciledAt"] = job.get("updatedAt") or runtime._now_ms()
                    job_queue._remove_round_checkpoint(job["jobId"])
                    changed = True
            if changed:
                job_queue._save_jobs_locked()
        return {**result, "clearedTasks": len(cleared)}
