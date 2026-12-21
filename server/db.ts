import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PermissionCheckItem } from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'gateway.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'user')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    video_url TEXT NOT NULL DEFAULT '',
    video_title TEXT NOT NULL DEFAULT 'AI Gateway Hub — System Walkthrough',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cloudflare_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    account_id TEXT NOT NULL DEFAULT '',
    gateway_id TEXT NOT NULL DEFAULT '',
    admin_token_enc TEXT NOT NULL DEFAULT '',
    admin_token_masked TEXT NOT NULL DEFAULT '',
    runtime_token_enc TEXT NOT NULL DEFAULT '',
    runtime_token_masked TEXT NOT NULL DEFAULT '',
    default_relay_url TEXT NOT NULL DEFAULT '',
    default_provider_slug TEXT NOT NULL DEFAULT 'custom-relay',
    last_verified_at TEXT,
    checklist_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    environment TEXT NOT NULL DEFAULT 'production' CHECK (environment IN ('production', 'staging', 'development', 'research', 'client')),
    default_model TEXT NOT NULL DEFAULT 'gemini-helium',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS relay_keys (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    alias TEXT NOT NULL,
    provider_slug TEXT NOT NULL,
    masked_key TEXT NOT NULL,
    raw_key_enc TEXT NOT NULL,
    relay_base_url TEXT NOT NULL,
    assigned_model TEXT NOT NULL DEFAULT 'gemini-helium',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'rejected')),
    rejection_reason TEXT,
    cf_secret_name TEXT,
    cf_provider_registered INTEGER NOT NULL DEFAULT 0,
    requests_count INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0,
    last_test_status TEXT,
    last_test_at TEXT,
    approved_by TEXT,
    approved_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS usage_daily (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    key_id TEXT,
    model TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
    FOREIGN KEY (key_id) REFERENCES relay_keys(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS cf_usage_logs (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    date TEXT NOT NULL,
    user_id TEXT,
    channel_id TEXT,
    key_id TEXT,
    provider TEXT NOT NULL DEFAULT 'unknown',
    model TEXT NOT NULL DEFAULT 'unknown',
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    status_code INTEGER NOT NULL DEFAULT 0,
    cached INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE SET NULL,
    FOREIGN KEY (key_id) REFERENCES relay_keys(id) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_cf_usage_date ON cf_usage_logs(date);
  CREATE INDEX IF NOT EXISTS idx_cf_usage_user_date ON cf_usage_logs(user_id, date);

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'success', 'warning')),
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS approval_logs (
    id TEXT PRIMARY KEY,
    key_id TEXT NOT NULL,
    admin_id TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    final_status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (key_id) REFERENCES relay_keys(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    model TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_trace_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

export const DEFAULT_CHECKLIST: PermissionCheckItem[] = [
  {
    id: 'token_valid',
    label: 'Cloudflare API Token Valid & Active',
    description: 'Confirms the Admin/Setup API token is active and accepted by Cloudflare.',
    passed: null,
    hint: 'Enter a valid Cloudflare API Token with active status and click Check Permissions.',
    source: 'not_configured',
  },
  {
    id: 'account_verified',
    label: 'Cloudflare Account ID Verified',
    description: 'Confirms the configured Account ID matches an accessible Cloudflare account.',
    passed: null,
    hint: 'Copy the 32-character Account ID from your Cloudflare dashboard URL or sidebar.',
    source: 'not_configured',
  },
  {
    id: 'gateway_read',
    label: 'AI Gateway – Read / List Permission',
    description: 'Allows listing gateways and reading analytics configuration.',
    passed: null,
    hint: 'Add Account -> AI Gateway -> Read permission to your Admin API Token.',
    source: 'not_configured',
  },
  {
    id: 'gateway_edit',
    label: 'AI Gateway – Edit / Write Permission (Gateways & Custom Providers)',
    description: 'Allows registering custom relay providers and binding gateway routes.',
    passed: null,
    hint: 'Add Account -> AI Gateway -> Edit permission to your Admin API Token.',
    source: 'not_configured',
  },
  {
    id: 'secrets_store_edit',
    label: 'Account Secrets Store – Edit Permission (BYOK Storage)',
    description: 'Allows storing approved relay API keys securely inside Secrets Store.',
    passed: null,
    hint: 'Add Account -> Secrets Store -> Edit permission to your Admin API Token.',
    source: 'not_configured',
  },
  {
    id: 'gateway_run',
    label: 'AI Gateway – Run Permission (Authenticated Requests)',
    description: 'Allows authenticated inference requests using the Runtime or Admin token.',
    passed: null,
    hint: 'Grant Account -> AI Gateway -> Run permission on your Runtime or Admin token.',
    source: 'not_configured',
  },
  {
    id: 'relay_provider_reachable',
    label: 'Custom Relay Provider Registered & Reachable (HTTPS)',
    description: 'Verifies the default custom relay base URL uses HTTPS and responds cleanly.',
    passed: null,
    hint: 'Provide a publicly reachable HTTPS relay endpoint (no localhost or private IPs).',
    source: 'not_configured',
  },
  {
    id: 'byok_key_linked',
    label: 'BYOK Relay Key Linked to Gateway',
    description: 'Checks whether at least one approved relay key is linked to this gateway.',
    passed: null,
    hint: 'Approve a user-submitted relay key below to bind it to the AI Gateway.',
    source: 'not_configured',
  },
];

const nowIso = new Date().toISOString();
db.prepare(`
  INSERT OR IGNORE INTO app_settings (id, video_url, video_title, updated_at)
  VALUES (1, '', 'AI Gateway Hub — System Walkthrough', ?)
`).run(nowIso);

db.prepare(`
  INSERT OR IGNORE INTO cloudflare_config (id, checklist_json, updated_at)
  VALUES (1, ?, ?)
`).run(JSON.stringify(DEFAULT_CHECKLIST), nowIso);

export function getChecklist(): PermissionCheckItem[] {
  const row = db.prepare('SELECT checklist_json FROM cloudflare_config WHERE id = 1').get() as { checklist_json?: string } | undefined;
  if (!row?.checklist_json) return DEFAULT_CHECKLIST;
  try {
    const parsed = JSON.parse(row.checklist_json);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed as PermissionCheckItem[];
    return DEFAULT_CHECKLIST;
  } catch {
    return DEFAULT_CHECKLIST;
  }
}

export function createNotification(
  id: string,
  userId: string,
  title: string,
  message: string,
  type: 'info' | 'success' | 'warning' = 'info'
): void {
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(id, userId, title, message, type, new Date().toISOString());
}
