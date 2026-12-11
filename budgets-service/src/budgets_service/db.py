import sqlite3
import threading
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  limit_minor INTEGER NOT NULL CHECK (limit_minor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, category_id)
);
CREATE TABLE IF NOT EXISTS budget_alerts (
  user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  month TEXT NOT NULL,
  budget_id TEXT NOT NULL,
  limit_minor INTEGER NOT NULL,
  spent_minor INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, category_id, month)
);
"""


def connect(db_path: str) -> tuple[sqlite3.Connection, threading.Lock]:
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn, threading.Lock()
