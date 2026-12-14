"""Run workbench business rules (store.js / settlement.js) on the server via the bundled Node.

The browser and the server share one implementation of task rules. Each call reads
the current data from state_store, runs one operation in Node, and commits whatever
the operation changed, guarded by the versions it started from. If a browser tab
saved in between, the operation is simply re-run on the newer data.
"""

import json
import os
import shutil
import subprocess
import threading

import state_store

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
RUNNER = os.path.join(PROJECT_ROOT, "store_ops.cjs")
_op_lock = threading.Lock()


class StoreOpError(Exception):
    pass


def _node_executable():
    portable = os.path.join(PROJECT_ROOT, "runtime", "node", "node.exe" if os.name == "nt" else "node")
    if os.path.isfile(portable):
        return portable
    found = shutil.which("node")
    if found:
        return found
    raise StoreOpError("未找到 Node.js 运行时（runtime/node/node.exe 或系统 PATH），无法在后台结算任务。")


def _run_node(payload, timeout):
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        [_node_executable(), RUNNER],
        input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        capture_output=True,
        timeout=timeout,
        creationflags=creationflags,
        cwd=PROJECT_ROOT,
    )
    try:
        out = json.loads(proc.stdout.decode("utf-8") or "{}")
    except ValueError as exc:
        raise StoreOpError(f"结算进程输出无法解析：{proc.stderr.decode('utf-8', 'replace')[:800]}") from exc
    if not out.get("ok"):
        raise StoreOpError(str(out.get("error") or proc.stderr.decode("utf-8", "replace"))[:2000])
    return out


def project_delivery(task_id, scope):
    task, _ = state_store.get_task(task_id)
    if task is None:
        return None
    key = "workbench_member_outputs_v1"
    outputs = state_store.get_collection(key, {})
    return _run_node({
        "op": "projectDelivery",
        "args": {"scope": scope},
        "tasks": [task],
        "collections": {key: json.dumps(outputs, ensure_ascii=False)},
    }, timeout=15).get("result")


def clear_deleted_outputs(selection, cleanup, now, section="deleted"):
    with state_store.serialize_changes():
        snapshot = state_store.snapshot()
        payload = {
            "tasks": [entry["data"] for entry in snapshot["tasks"]],
            "collections": {key: entry["value"] for key, entry in snapshot["collections"].items()},
        }
        plan = _run_node({**payload, "op": "deletedOutputPlan",
                          "args": {"selection": selection, "now": now, "section": section}}, timeout=30)["result"]
        results = cleanup(plan)
        updates = results.pop("updates")
        if not updates:
            return results
        records = _run_node({**payload, "op": "clearDeletedOutputRecords",
                             "args": {"results": updates, "now": now}}, timeout=30)["result"]
        task_versions = {entry["data"]["id"]: entry["version"] for entry in snapshot["tasks"]}
        output_key = "workbench_member_outputs_v1"
        outputs = snapshot["collections"].get(output_key, {})
        changed_outputs = records["memberOutputs"]
        cols = []
        if changed_outputs != state_store.get_collection(output_key, {}):
            cols.append({"key": output_key, "value": json.dumps(changed_outputs, ensure_ascii=False),
                         "baseVersion": outputs.get("version", 0)})
        state_store.commit(collections=cols, tasks=[
            {"id": task["id"], "data": task, "baseVersion": task_versions[task["id"]]}
            for task in records["tasks"]
        ])
        return {**results, "clearedIds": [entry["id"] for entry in updates if not entry["failed"]]}


def task_space_plan(section, now):
    snapshot = state_store.snapshot()
    keys = ("workbench_member_outputs_v1", "workbench_preferences_v1")
    return _run_node({
        "op": "taskSpacePlan", "args": {"section": section, "now": now},
        "tasks": [entry["data"] for entry in snapshot["tasks"]],
        "collections": {key: snapshot["collections"][key]["value"] for key in keys if key in snapshot["collections"]},
    }, timeout=20)["result"]


def run(op, args=None, retries=4, timeout=60):
    """Run one store operation and commit its changes. Returns the operation's result."""
    with _op_lock:
        last_conflict = None
        for _ in range(retries):
            snap = state_store.snapshot()
            payload = {
                "op": op,
                "args": args or {},
                "collections": {k: v["value"] for k, v in snap["collections"].items()},
                "tasks": [entry["data"] for entry in snap["tasks"]],
            }
            col_versions = {k: v["version"] for k, v in snap["collections"].items()}
            task_versions = {entry["data"]["id"]: entry["version"] for entry in snap["tasks"]}
            out = _run_node(payload, timeout)
            if op == "prepareCycles" and payload["args"].get("dryRun"):
                return out.get("result")

            cols = [{"key": k, "value": v, "baseVersion": col_versions.get(k, 0)}
                    for k, v in (out.get("collections") or {}).items()]
            tasks = [{"id": t["id"], "data": t, "baseVersion": task_versions.get(t["id"], 0)}
                     for t in (out.get("tasks") or []) if isinstance(t, dict) and t.get("id")]
            tasks += [{"id": tid, "data": None, "baseVersion": task_versions.get(tid, 0)}
                      for tid in (out.get("removedTasks") or [])]
            if not cols and not tasks and out.get("taskOrder") is None:
                return out.get("result")
            try:
                state_store.commit(collections=cols, tasks=tasks, task_order=out.get("taskOrder"))
                return out.get("result")
            except state_store.Conflict as exc:
                last_conflict = exc
                continue
        raise StoreOpError(f"数据持续被其他页面修改，本次后台结算稍后重试（{len(last_conflict.conflicts)} 处冲突）")
