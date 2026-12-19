-- Contacts = every WhatsApp number that talks to us. Business contacts double as sales leads.
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  kind TEXT NOT NULL DEFAULT 'unknown',     -- unknown | business | personal
  stage TEXT NOT NULL DEFAULT 'new',        -- new | interested | demo | joined | lost
  child_name TEXT, class TEXT, joining_date TEXT,
  fee_amount INTEGER,                       -- ₹ agreed/collected, for sales tracking
  bot_paused INTEGER NOT NULL DEFAULT 0,    -- 1 = you took over this chat
  needs_attention INTEGER NOT NULL DEFAULT 0,
  summary TEXT,                             -- agent's running summary
  followups_sent INTEGER NOT NULL DEFAULT 0,
  next_followup_at TEXT,
  last_in_at TEXT, last_out_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  direction TEXT NOT NULL,                  -- in | out
  author TEXT NOT NULL,                     -- parent | agent | admin | auto
  body TEXT NOT NULL,
  status TEXT NOT NULL,                     -- received | queued | sent | failed
  wa_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_msg_contact ON messages(contact_id, id);
-- Sales / activity log: classification, stage changes, fees, handoffs, pauses.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER REFERENCES contacts(id),
  type TEXT NOT NULL,
  data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO settings VALUES
  ('bot_enabled','1'),
  ('auto_followups','1'),
  ('followup_days','2'),
  ('max_followups','3'),
  ('knowledge', 'Easy Maths — maths coaching.
Classes: 5 to 10 (all boards). Batches: Mon/Wed/Fri 4–5:30 pm and Tue/Thu/Sat 5–6:30 pm.
Fees: ₹2,000/month (Class 5–8), ₹2,500/month (Class 9–10). Free demo class available.
Location/timing questions or anything unknown: say the teacher will confirm shortly.');
