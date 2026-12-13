"""Finished missions, kept in a local SQLite file for replay."""
import json
import os
import sqlite3
import zlib
from contextlib import closing
from datetime import datetime, timezone

PATH = os.environ.get("POSEIDON_DB", os.path.join(os.path.dirname(os.path.abspath(__file__)), "missions.db"))


def _db():
    db = sqlite3.connect(PATH)
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE IF NOT EXISTS exercises (id INTEGER PRIMARY KEY, ended TEXT, info TEXT, data BLOB)")
    return db


def save(info, frames, log):
    blob = zlib.compress(json.dumps({"frames": frames, "log": log}).encode())
    with closing(_db()) as db, db:
        return db.execute("INSERT INTO exercises (ended, info, data) VALUES (?, ?, ?)",
                          (datetime.now(timezone.utc).isoformat(timespec="seconds"), json.dumps(info), blob)).lastrowid


def next_reference():
    """Mission numbers run through the year: SAR-2026-0001. Demos are not counted."""
    year = datetime.now().year
    with closing(_db()) as db:
        used = [json.loads(r["info"]).get("reference") or "" for r in db.execute("SELECT info FROM exercises")]
    last = max((int(u[9:]) for u in used if u.startswith(f"SAR-{year}-")), default=0)
    return f"SAR-{year}-{last + 1:04d}"


def recent(limit=50):
    with closing(_db()) as db:
        rows = db.execute("SELECT id, ended, info FROM exercises ORDER BY id DESC LIMIT ?", (limit,))
        return [{"id": r["id"], "ended": r["ended"], **json.loads(r["info"])} for r in rows]


def load(key):
    with closing(_db()) as db:
        r = db.execute("SELECT * FROM exercises WHERE id = ?", (key,)).fetchone()
    return r and {"id": r["id"], "ended": r["ended"], **json.loads(r["info"]),
                  **json.loads(zlib.decompress(r["data"]))}
