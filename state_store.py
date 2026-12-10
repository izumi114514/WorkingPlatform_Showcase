"""Server-side store for workbench data (tasks, members, settings).

The browser used to keep everything in localStorage. Data now lives in one
SQLite file; the browser loads it on start, commits changes with the version
it last saw, and polls for changes made elsewhere (another tab or the server).

Two kinds of records:
- collections: one JSON value per former localStorage key (members, categories...)
- tasks: one row per task, so a change to one task never conflicts with another

Every write bumps a global revision; rows remember the revision of their last
write, which gives a cheap "what changed since N" feed. Deleted tasks leave a
tombstone row (data NULL) so other pages learn about the removal.

Each account has its own database file (see accounts.py). Every function here works on
the database the calling thread selected with using(); without one, on the default
database given to init() (the admin account's, where all data lived before accounts).
"""

import contextlib
import json
import os
import sqlite3
import threading
import time

TASKS_KEY = "workbench_tasks_v1"
TASK_ORDER_KEY = "__task_order"

_lock = threading.RLock()
_db_path = None
_conn = None
_conns = {}  # normalized path -> connection
_local = threading.local()


class Conflict(Exception):
    def __init__(self, conflicts):
        super().__init__("state conflict")
        self.conflicts = conflicts


@contextlib.contextmanager
def serialize_changes():
    """Keep a state check and its filesystem-backed update on the same snapshot."""
    with _lock:
        yield


def _now_ms():
    return int(time.time() * 1000)


_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (
    key TEXT PRIMARY KEY,
    value TEXT,
    version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    data TEXT,
    version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_revision ON tasks(revision);
CREATE INDEX IF NOT EXISTS collections_revision ON collections(revision);
"""


def _open(db_path):
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False, isolation_level=None)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.executescript(_SCHEMA)
    return conn


def init(db_path):
    """Open (or create) the default database. Safe to call again with another path (tests).

    The default database is the admin account's (the data from before accounts existed).
    Other accounts' databases are opened on first use through using().
    """
    global _db_path, _conn
    with _lock:
        for conn in list(_conns.values()):
            conn.close()
        _conns.clear()
        _db_path = db_path
        _conn = _open(db_path)
        _conns[os.path.normcase(os.path.abspath(db_path))] = _conn


@contextlib.contextmanager
def using(db_path):
    """Within this block, this thread reads and writes `db_path` (None: the default database)."""
    prev = getattr(_local, "path", None)
    _local.path = db_path
    try:
        yield
    finally:
        _local.path = prev


def _current_path():
    return getattr(_local, "path", None) or _db_path


def _db():
    """The connection for the database this thread is working on. Call with _lock held."""
    path = getattr(_local, "path", None)
    if not path:
        return _conn
    norm = os.path.normcase(os.path.abspath(path))
    conn = _conns.get(norm)
    if conn is None:
        conn = _open(path)
        _conns[norm] = conn
    return conn


def _meta(key, default=None):
    row = _db().execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row[0] if row else default


def _set_meta(key, value):
    _db().execute(
        "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, str(value)),
    )


def revision():
    with _lock:
        return int(_meta("revision", 0))


def is_initialized():
    with _lock:
        return _meta("initialized") == "1"


def _ordered_tasks(rows, order):
    pos = {tid: i for i, tid in enumerate(order or [])}
    items = [(json.loads(data), version) for (_tid, data, version) in rows if data is not None]
    # Tasks missing from the saved order (created elsewhere) go first, newest first.
    items.sort(key=lambda it: (
        0 if it[0].get("id") not in pos else 1,
        -(it[0].get("createdAt") or 0) if it[0].get("id") not in pos else pos[it[0]["id"]],
    ))
    return [{"data": data, "version": version} for data, version in items]


def snapshot():
    """Everything the browser needs on start."""
    with _lock:
        cols = {}
        order = []
        for key, value, version in _db().execute("SELECT key, value, version FROM collections"):
            if value is None:
                continue
            if key == TASK_ORDER_KEY:
                order = json.loads(value)
                continue
            cols[key] = {"value": value, "version": version}
        rows = _db().execute("SELECT id, data, version FROM tasks").fetchall()
        return {
            "initialized": _meta("initialized") == "1",
            "revision": int(_meta("revision", 0)),
            "collections": cols,
            "tasks": _ordered_tasks(rows, order),
        }


def changes_since(since):
    """Rows written after revision `since` (including task tombstones)."""
    since = int(since or 0)
    with _lock:
        cols = {}
        order = None
        for key, value, version in _db().execute(
            "SELECT key, value, version FROM collections WHERE revision > ?", (since,)
        ):
            if key == TASK_ORDER_KEY:
                order = json.loads(value) if value else []
                continue
            cols[key] = {"value": value, "version": version}
        tasks, removed = [], []
        for tid, data, version in _db().execute(
            "SELECT id, data, version FROM tasks WHERE revision > ?", (since,)
        ):
            if data is None:
                removed.append({"id": tid, "version": version})
            else:
                tasks.append({"data": json.loads(data), "version": version})
        return {
            "revision": int(_meta("revision", 0)),
            "collections": cols,
            "tasks": tasks,
            "removedTasks": removed,
            "taskOrder": order,
        }


def _bump_revision():
    rev = int(_meta("revision", 0)) + 1
    _set_meta("revision", rev)
    return rev


def commit(collections=None, tasks=None, task_order=None):
    """Apply a batch atomically.

    collections: [{key, value (JSON text or None), baseVersion}]
    tasks: [{id, data (dict or None to delete), baseVersion}]
    baseVersion 0 means "I believe this does not exist yet".
    Raises Conflict listing every record whose stored version differs.
    """
    collections = collections or []
    tasks = tasks or []
    now = _now_ms()
    with _lock:
        conflicts = []
        for item in collections:
            row = _db().execute("SELECT version, value FROM collections WHERE key=?", (item["key"],)).fetchone()
            current = row[0] if row else 0
            if int(item.get("baseVersion") or 0) != current:
                conflicts.append({"kind": "collection", "key": item["key"], "version": current,
                                  "value": row[1] if row else None})
        for item in tasks:
            row = _db().execute("SELECT version, data FROM tasks WHERE id=?", (item["id"],)).fetchone()
            current = row[0] if row else 0
            if int(item.get("baseVersion") or 0) != current:
                conflicts.append({"kind": "task", "id": item["id"], "version": current,
                                  "data": json.loads(row[1]) if row and row[1] else None})
        if conflicts:
            raise Conflict(conflicts)

        _db().execute("BEGIN IMMEDIATE")
        try:
            rev = _bump_revision()
            versions = {"collections": {}, "tasks": {}}
            for item in collections:
                version = int(item.get("baseVersion") or 0) + 1
                _db().execute(
                    "INSERT INTO collections(key, value, version, revision, updated_at) VALUES(?,?,?,?,?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value, version=excluded.version, "
                    "revision=excluded.revision, updated_at=excluded.updated_at",
                    (item["key"], item.get("value"), version, rev, now),
                )
                versions["collections"][item["key"]] = version
            for item in tasks:
                version = int(item.get("baseVersion") or 0) + 1
                data = item.get("data")
                _db().execute(
                    "INSERT INTO tasks(id, data, version, revision, updated_at) VALUES(?,?,?,?,?) "
                    "ON CONFLICT(id) DO UPDATE SET data=excluded.data, version=excluded.version, "
                    "revision=excluded.revision, updated_at=excluded.updated_at",
                    (item["id"], json.dumps(data, ensure_ascii=False) if data is not None else None,
                     version, rev, now),
                )
                versions["tasks"][item["id"]] = version
            if task_order is not None:
                # Order is presentation only: last writer wins, no version check.
                _db().execute(
                    "INSERT INTO collections(key, value, version, revision, updated_at) VALUES(?,?,1,?,?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value, version=collections.version+1, "
                    "revision=excluded.revision, updated_at=excluded.updated_at",
                    (TASK_ORDER_KEY, json.dumps(list(task_order), ensure_ascii=False), rev, now),
                )
            _set_meta("initialized", "1")
            _db().execute("COMMIT")
        except Exception:
            _db().execute("ROLLBACK")
            raise
        return {"revision": rev, "versions": versions}


def import_legacy(collections, tasks):
    """Move a browser's localStorage into the store, once.

    The first browser that brings real tasks is imported, even if an empty browser
    connected earlier and saved starter data; its settings replace the starter ones
    and existing cards are kept. After that, other browsers' old data is not
    imported (they keep it locally). Returns None when nothing was imported.
    """
    with _lock:
        if _meta("legacyImported") == "1":
            return None
        tasks = [t for t in (tasks or []) if isinstance(t, dict) and t.get("id")]
        cols = {k: v for k, v in (collections or {}).items() if k != TASKS_KEY and isinstance(v, str)}
        if _meta("initialized") == "1" and not tasks:
            return None
        current_cols = dict(_db().execute("SELECT key, version FROM collections").fetchall())
        current_tasks = dict(_db().execute("SELECT id, version FROM tasks").fetchall())
        existing_order = [row[0] for row in _db().execute(
            "SELECT id FROM tasks WHERE data IS NOT NULL").fetchall() if row[0] not in {t["id"] for t in tasks}]
        result = commit(
            collections=[{"key": k, "value": v, "baseVersion": current_cols.get(k, 0)} for k, v in cols.items()],
            tasks=[{"id": t["id"], "data": t, "baseVersion": current_tasks.get(t["id"], 0)} for t in tasks],
            task_order=[t["id"] for t in tasks] + existing_order,
        )
        if tasks:
            _set_meta("legacyImported", "1")
        return result


def db_path():
    return _current_path()


def backup_to(path):
    """Copy the whole database into `path` (a consistent snapshot, safe while in use)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with _lock:
        dst = sqlite3.connect(path)
        try:
            _db().backup(dst)
        finally:
            dst.close()


def restore_from(path):
    """Replace all data with the contents of a backup file.

    Written as one ordinary commit on top of the current data (new versions, one new
    revision, tombstones for tasks the backup does not have), so pages that are open
    pick up the change through the usual change feed instead of holding stale versions.
    """
    src = sqlite3.connect(path)
    try:
        backup_cols = dict(src.execute("SELECT key, value FROM collections").fetchall())
        backup_tasks = {tid: data for tid, data in src.execute("SELECT id, data FROM tasks") if data is not None}
    finally:
        src.close()
    order_text = backup_cols.pop(TASK_ORDER_KEY, None)
    order = json.loads(order_text) if order_text else list(backup_tasks.keys())
    with _lock:
        current_cols = dict(_db().execute("SELECT key, version FROM collections").fetchall())
        current_cols.pop(TASK_ORDER_KEY, None)
        current_tasks = {}
        live_tasks = set()
        for tid, version, data_is_null in _db().execute("SELECT id, version, data IS NULL FROM tasks"):
            current_tasks[tid] = version
            if not data_is_null:
                live_tasks.add(tid)
        col_items = [
            {"key": key, "value": backup_cols.get(key), "baseVersion": current_cols.get(key, 0)}
            for key in set(current_cols) | set(backup_cols)
        ]
        # Tasks that exist now but not in the backup get a tombstone; ones already gone stay as they are.
        task_items = [
            {"id": tid, "data": json.loads(backup_tasks[tid]) if tid in backup_tasks else None,
             "baseVersion": current_tasks.get(tid, 0)}
            for tid in live_tasks | set(backup_tasks)
        ]
        return commit(collections=col_items, tasks=task_items, task_order=order)


# ---- server-side helpers (scheduler, background jobs) ----

def get_task(task_id):
    with _lock:
        row = _db().execute("SELECT data, version FROM tasks WHERE id=?", (task_id,)).fetchone()
        if not row or row[0] is None:
            return None, 0
        return json.loads(row[0]), row[1]


def list_tasks():
    with _lock:
        order_row = _db().execute("SELECT value FROM collections WHERE key=?", (TASK_ORDER_KEY,)).fetchone()
        order = json.loads(order_row[0]) if order_row and order_row[0] else []
        rows = _db().execute("SELECT id, data, version FROM tasks").fetchall()
        return [item["data"] for item in _ordered_tasks(rows, order)]


def get_collection(key, default=None):
    with _lock:
        row = _db().execute("SELECT value FROM collections WHERE key=?", (key,)).fetchone()
        if not row or row[0] is None:
            return default
        try:
            return json.loads(row[0])
        except ValueError:
            return default


def update_task(task_id, mutate, retries=5):
    """Read-modify-write one task on the server. `mutate(task)` edits in place and
    returns True to save. Returns the saved task or None."""
    for _ in range(retries):
        task, version = get_task(task_id)
        if task is None:
            return None
        if not mutate(task):
            return task
        try:
            commit(tasks=[{"id": task_id, "data": task, "baseVersion": version}])
            return task
        except Conflict:
            continue
    return None
