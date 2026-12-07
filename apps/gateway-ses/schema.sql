CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  to_address TEXT NOT NULL DEFAULT '',
  folder TEXT NOT NULL,
  prev_folder TEXT,
  from_email TEXT NOT NULL DEFAULT '',
  from_name TEXT,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  bcc_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  body_html TEXT,
  body_text TEXT,
  date TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  message_id_header TEXT,
  references_header TEXT,
  in_reply_to TEXT,
  list_unsubscribe TEXT,
  list_unsubscribe_post TEXT,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  raw_key TEXT,
  ses_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_folder_date ON messages (to_address, folder, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages (to_address, thread_id, date ASC);
CREATE INDEX IF NOT EXISTS idx_messages_starred ON messages (to_address, is_starred, date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_dedupe ON messages (to_address, message_id_header);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_ses_id ON messages (to_address, ses_message_id);
CREATE INDEX IF NOT EXISTS idx_messages_raw_key ON messages (raw_key);

CREATE TABLE IF NOT EXISTS tokens (
  address TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sender_names (
  address TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscription (
  address TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  failing_since TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
