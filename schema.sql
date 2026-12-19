CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_name TEXT NOT NULL,
  class TEXT NOT NULL,
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',      -- new | followup | joined | not_interested
  joining_date TEXT,
  notes TEXT,
  followups_sent INTEGER NOT NULL DEFAULT 0,
  next_followup_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_id INTEGER NOT NULL REFERENCES inquiries(id),
  kind TEXT NOT NULL,                      -- welcome | followup | joining
  body TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,         -- 1 = sent by API, 0 = waiting for one-tap send
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
