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
  status TEXT NOT NULL,                     -- received | queued | sending | sent | failed | discarded
  wa_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_msg_contact ON messages(contact_id, id);
CREATE INDEX IF NOT EXISTS idx_msg_created ON messages(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_wa ON messages(wa_id); -- the same WhatsApp message is only handled once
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
  ('bot_enabled','0'),                     -- stays OFF until you fill in real facts in Settings
  ('auto_followups','1'),
  ('followup_days','2'),
  ('max_followups','3'),
  ('followup_text', 'Hello{name}! Following up from Easy Maths{child}. Have you decided about joining? Happy to answer any questions or share the joining details.'),
  ('knowledge', 'Easy Maths — maths coaching.
Classes taught: [FILL IN, e.g. Class 5 to 10, CBSE/ICSE]
Batch days and timings: [FILL IN]
Monthly fees per class: [FILL IN]
Demo class: [FILL IN — free? which day?]
Address / area: [FILL IN]
Anything not listed here: say the teacher will confirm shortly.');
INSERT OR IGNORE INTO settings VALUES ('auto_send','0'), ('ignore_numbers','');
-- One connected WhatsApp number. token_enc is encrypted with a key derived from WA_APP_SECRET.
CREATE TABLE IF NOT EXISTS wa_connection (
  id INTEGER PRIMARY KEY CHECK (id=1),
  phone_id TEXT NOT NULL, waba_id TEXT NOT NULL, display_phone TEXT,
  token_enc TEXT NOT NULL, expires_at TEXT,
  connected_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- The 60-day key made from WA_TOKEN (Meta's test number). src is a fingerprint of WA_TOKEN, so a newly saved key is swapped again.
CREATE TABLE IF NOT EXISTS wa_long_key (
  id INTEGER PRIMARY KEY CHECK (id=1),
  src TEXT NOT NULL, token_enc TEXT, expires_at TEXT, error TEXT,
  tried_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- PIN tries, to stop guessing. Cleared after a correct login.
CREATE TABLE IF NOT EXISTS login_tries (ip TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')));
