import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  bindKeyToCloudflareGateway,
  getCfConfigRow,
  getLastUsageSyncAt,
  isCloudflareConfigured,
  pingRelayHttps,
  runCloudflarePermissionAudit,
  syncCloudflareGatewayUsage,
} from './server/cloudflare.ts';
import {
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  generateStrongPassword,
  hashPassword,
  hashToken,
  isEncryptionPersistent,
  maskSecret,
  verifyPassword,
} from './server/crypto.ts';
import { createNotification, db, DEFAULT_CHECKLIST, getChecklist } from './server/db.ts';
import { generateApprovalAgentNote, runAgentChat } from './server/gemini.ts';
import {
  sanitizeDeepForUser,
  stripVendorTerms,
  suggestProviderSlug,
  validateRelayHttpsUrl,
  validateVideoUrl,
} from './server/whitelabel.ts';
import type { AuthUser, UserRole } from './src/types.ts';

interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Security headers suitable for iframe preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function mapUserRow(row: {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  status: 'active' | 'suspended';
  created_at: string;
}): AuthUser {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
  };
}

function getAppLoginUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    return `${configured.replace(/\/+$/, '')}/login`;
  }
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}/login`;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const tokenHash = hashToken(match[1].trim());
  const row = db
    .prepare(`
      SELECT u.id, u.full_name, u.email, u.role, u.status, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        id: string;
        full_name: string;
        email: string;
        role: UserRole;
        status: 'active' | 'suspended';
        created_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  if (row.status !== 'active') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
    res.status(403).json({ error: 'This account has been suspended.' });
    return;
  }

  req.user = mapUserRow(row);
  req.sessionTokenHash = tokenHash;
  next();
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  next();
}

function createSession(userId: string): string {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, now.toISOString(), expires.toISOString());
  return token;
}

function getAppSettings(): { videoUrl: string; videoTitle: string } {
  const row = db.prepare('SELECT video_url, video_title FROM app_settings WHERE id = 1').get() as
    | { video_url: string; video_title: string }
    | undefined;
  return {
    videoUrl: row?.video_url || '',
    videoTitle: row?.video_title || 'AI Gateway Hub — System Walkthrough',
  };
}

function sendRoleJson(req: AuthedRequest, res: Response, payload: unknown, statusCode = 200): void {
  const isSuper = req.user?.role === 'super_admin';
  res.status(statusCode).json(isSuper ? payload : sanitizeDeepForUser(payload));
}

function countSuperAdmins(): number {
  const row = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'").get() as { cnt: number };
  return row.cnt;
}

// ---------- Health ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ---------- Auth ----------
app.get('/api/auth/bootstrap-status', (_req, res) => {
  res.json({ needsSetup: countSuperAdmins() === 0 });
});

const setupSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
});

app.post('/api/auth/setup', (req, res) => {
  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup fields.' });
    return;
  }

  let createdUser: AuthUser | null = null;
  let token = '';
  try {
    db.exec('BEGIN IMMEDIATE;');
    const existing = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'").get() as { cnt: number };
    if (existing.cnt > 0) {
      db.exec('ROLLBACK;');
      res.status(403).json({ error: 'Public registration is locked. Please sign in with an approved account.' });
      return;
    }

    const id = crypto.randomUUID();
    const email = parsed.data.email.toLowerCase();
    const passwordHash = hashPassword(parsed.data.password);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, full_name, email, password_hash, role, status, created_by, created_at)
      VALUES (?, ?, ?, ?, 'super_admin', 'active', NULL, ?)
    `).run(id, parsed.data.fullName, email, passwordHash, now);

    // Create an initial starter channel so the workspace feels immediately usable
    db.prepare(`
      INSERT INTO channels (id, user_id, name, description, environment, default_model, created_at)
      VALUES (?, ?, 'Production API', 'Primary production routing channel.', 'production', 'gemini-helium', ?)
    `).run(crypto.randomUUID(), id, now);

    createNotification(
      crypto.randomUUID(),
      id,
      'Super Admin Workspace Initialized',
      'Public registration is now locked. Configure your gateway credentials in Settings to run the 8-point verification check.',
      'info'
    );

    token = createSession(id);
    createdUser = { id, fullName: parsed.data.fullName, email, role: 'super_admin', status: 'active', createdAt: now };
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : 'Setup failed.';
    res.status(500).json({ error: msg.includes('UNIQUE') ? 'An account with this email already exists.' : 'Could not complete setup.' });
    return;
  }

  res.status(201).json({ token, user: createdUser, video: getAppSettings() });
});

const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const row = db
    .prepare(`
      SELECT id, full_name, email, password_hash, role, status, created_at
      FROM users WHERE email = ?
    `)
    .get(email) as
    | {
        id: string;
        full_name: string;
        email: string;
        password_hash: string;
        role: UserRole;
        status: 'active' | 'suspended';
        created_at: string;
      }
    | undefined;

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (row.status !== 'active') {
    res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
    return;
  }

  const token = createSession(row.id);
  const user = mapUserRow(row);
  res.json({
    token,
    user,
    video: getAppSettings(),
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const unread = db
    .prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user!.id) as { cnt: number };
  sendRoleJson(req, res, {
    user: req.user,
    unreadNotifications: unread.cnt,
    video: getAppSettings(),
  });
});

// ---------- Overview ----------
app.get('/api/overview', requireAuth, (req: AuthedRequest, res) => {
  const isSuper = req.user!.role === 'super_admin';
  const scopeFilter = isSuper ? '' : 'WHERE user_id = ?';
  const scopeArgs = isSuper ? [] : [req.user!.id];

  const usage = db
    .prepare(`
      SELECT COUNT(*) as requests,
             COALESCE(SUM(tokens_in + tokens_out), 0) as tokens,
             COALESCE(SUM(cost_usd), 0) as cost_usd
      FROM cf_usage_logs ${scopeFilter}
    `)
    .get(...scopeArgs) as { requests: number; tokens: number; cost_usd: number };

  const channelsRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM channels ${scopeFilter}`)
    .get(...scopeArgs) as { cnt: number };

  const keysRow = db
    .prepare(`
      SELECT SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active,
             SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
      FROM relay_keys ${scopeFilter}
    `)
    .get(...scopeArgs) as { active: number | null; pending: number | null };

  const checklist = getChecklist();
  const verifiedTicks = checklist.filter((i) => i.passed === true).length;
  const totalTicks = checklist.length;
  const video = getAppSettings();

  let gatewayStatus: 'Active' | 'Needs Verification' | 'Setup Required' = 'Active';
  if (isSuper) {
    const cfg = getCfConfigRow();
    if (!cfg.admin_token_enc || !cfg.account_id) {
      gatewayStatus = 'Setup Required';
    } else if (verifiedTicks < totalTicks) {
      gatewayStatus = 'Needs Verification';
    } else {
      gatewayStatus = 'Active';
    }
  }

  const basePayload: Record<string, unknown> = {
    gatewayStatus,
    totalRequests: usage.requests,
    totalTokens: usage.tokens,
    estimatedCostUsd: Number(usage.cost_usd.toFixed(2)),
    activeChannels: channelsRow.cnt,
    activeKeys: keysRow.active || 0,
    pendingKeys: keysRow.pending || 0,
    videoUrl: video.videoUrl,
    videoTitle: video.videoTitle,
  };

  if (isSuper) {
    const usersRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    basePayload.verifiedTicks = verifiedTicks;
    basePayload.totalTicks = totalTicks;
    basePayload.totalUsers = usersRow.cnt;
  }

  sendRoleJson(req, res, basePayload);
});

// ---------- Notifications ----------
app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT id, title, message, type, is_read, created_at
      FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 30
    `)
    .all(req.user!.id) as Array<{
    id: string;
    title: string;
    message: string;
    type: 'info' | 'success' | 'warning';
    is_read: number;
    created_at: string;
  }>;

  sendRoleJson(req, res, {
    notifications: rows.map((r) => ({
      id: r.id,
      title: r.title,
      message: r.message,
      type: r.type,
      isRead: r.is_read === 1,
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

// ---------- Channels ----------
app.get('/api/channels', requireAuth, (req: AuthedRequest, res) => {
  const isSuper = req.user!.role === 'super_admin';
  const filterUserId = isSuper && typeof req.query.userId === 'string' && req.query.userId !== 'all' ? req.query.userId : null;

  let sql = `
    SELECT c.id, c.user_id, c.name, c.description, c.environment, c.default_model, c.created_at,
           u.full_name as owner_name,
           (SELECT COUNT(*) FROM relay_keys rk WHERE rk.channel_id = c.id) as total_keys,
           (SELECT COUNT(*) FROM relay_keys rk WHERE rk.channel_id = c.id AND rk.status = 'active') as active_keys,
           (SELECT COUNT(*) FROM relay_keys rk WHERE rk.channel_id = c.id AND rk.status = 'pending') as pending_keys,
           (SELECT COUNT(*) FROM relay_keys rk WHERE rk.channel_id = c.id AND rk.status = 'rejected') as rejected_keys,
           (SELECT COUNT(*) FROM cf_usage_logs l WHERE l.channel_id = c.id) as total_requests,
           (SELECT COALESCE(SUM(l.tokens_in + l.tokens_out), 0) FROM cf_usage_logs l WHERE l.channel_id = c.id) as total_tokens,
           (SELECT COALESCE(SUM(l.cost_usd), 0) FROM cf_usage_logs l WHERE l.channel_id = c.id) as cost_usd
    FROM channels c
    JOIN users u ON u.id = c.user_id
  `;
  const args: string[] = [];
  if (!isSuper) {
    sql += ' WHERE c.user_id = ?';
    args.push(req.user!.id);
  } else if (filterUserId) {
    sql += ' WHERE c.user_id = ?';
    args.push(filterUserId);
  }
  sql += ' ORDER BY c.created_at ASC';

  const rows = db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
  sendRoleJson(req, res, {
    channels: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      ownerName: r.owner_name,
      name: r.name,
      description: r.description,
      environment: r.environment,
      defaultModel: r.default_model,
      createdAt: r.created_at,
      totalKeys: Number(r.total_keys || 0),
      activeKeys: Number(r.active_keys || 0),
      pendingKeys: Number(r.pending_keys || 0),
      rejectedKeys: Number(r.rejected_keys || 0),
      totalRequests: Number(r.total_requests || 0),
      totalTokens: Number(r.total_tokens || 0),
      estimatedCostUsd: Number(Number(r.cost_usd || 0).toFixed(4)),
    })),
  });
});

const channelSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(240).optional().default(''),
  environment: z.enum(['production', 'staging', 'development', 'research', 'client']).default('production'),
  defaultModel: z.string().trim().min(2).max(80).default('gemini-helium'),
});

app.post('/api/channels', requireAuth, (req: AuthedRequest, res) => {
  const parsed = channelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel input.' });
    return;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO channels (id, user_id, name, description, environment, default_model, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, parsed.data.name, parsed.data.description, parsed.data.environment, parsed.data.defaultModel, now);

  sendRoleJson(
    req,
    res,
    {
      channel: {
        id,
        userId: req.user!.id,
        ownerName: req.user!.fullName,
        name: parsed.data.name,
        description: parsed.data.description,
        environment: parsed.data.environment,
        defaultModel: parsed.data.defaultModel,
        createdAt: now,
        totalKeys: 0,
        activeKeys: 0,
        pendingKeys: 0,
        rejectedKeys: 0,
        totalRequests: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
    },
    201
  );
});

app.patch('/api/channels/:id', requireAuth, (req: AuthedRequest, res) => {
  const channel = db.prepare('SELECT id, user_id FROM channels WHERE id = ?').get(req.params.id) as
    | { id: string; user_id: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  if (channel.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const parsed = channelSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel update.' });
    return;
  }

  const fields: string[] = [];
  const args: unknown[] = [];
  if (parsed.data.name !== undefined) {
    fields.push('name = ?');
    args.push(parsed.data.name);
  }
  if (parsed.data.description !== undefined) {
    fields.push('description = ?');
    args.push(parsed.data.description);
  }
  if (parsed.data.environment !== undefined) {
    fields.push('environment = ?');
    args.push(parsed.data.environment);
  }
  if (parsed.data.defaultModel !== undefined) {
    fields.push('default_model = ?');
    args.push(parsed.data.defaultModel);
  }
  if (fields.length > 0) {
    db.prepare(`UPDATE channels SET ${fields.join(', ')} WHERE id = ?`).run(...(args as Array<string>), channel.id);
  }
  res.json({ ok: true });
});

app.delete('/api/channels/:id', requireAuth, (req: AuthedRequest, res) => {
  const channel = db.prepare('SELECT id, user_id FROM channels WHERE id = ?').get(req.params.id) as
    | { id: string; user_id: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  if (channel.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  db.prepare('DELETE FROM channels WHERE id = ?').run(channel.id);
  res.json({ ok: true });
});

// ---------- Relay Keys ----------
function mapKeyRow(r: Record<string, unknown>, includeAdminFields: boolean) {
  const base: Record<string, unknown> = {
    id: r.id,
    channelId: r.channel_id,
    channelName: r.channel_name,
    userId: r.user_id,
    ownerName: r.owner_name,
    ownerEmail: r.owner_email,
    alias: r.alias,
    providerSlug: r.provider_slug,
    maskedKey: r.masked_key,
    relayBaseUrl: r.relay_base_url,
    assignedModel: r.assigned_model,
    status: r.status,
    rejectionReason: r.rejection_reason ?? null,
    requestsCount: Number(r.requests_count || 0),
    inputTokens: Number(r.input_tokens || 0),
    outputTokens: Number(r.output_tokens || 0),
    cachedTokens: Number(r.cached_tokens || 0),
    estimatedCostUsd: Number(Number(r.estimated_cost_usd || 0).toFixed(4)),
    lastTestStatus: r.last_test_status ?? null,
    lastTestAt: r.last_test_at ?? null,
    approvedAt: r.approved_at ?? null,
    createdAt: r.created_at,
  };
  if (includeAdminFields) {
    base.cfSecretName = r.cf_secret_name ?? null;
  }
  return base;
}

app.get('/api/channels/:channelId/keys', requireAuth, (req: AuthedRequest, res) => {
  const channel = db.prepare('SELECT id, user_id FROM channels WHERE id = ?').get(req.params.channelId) as
    | { id: string; user_id: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const isSuper = req.user!.role === 'super_admin';
  if (channel.user_id !== req.user!.id && !isSuper) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const statusFilter = typeof req.query.status === 'string' && ['pending', 'active', 'rejected'].includes(req.query.status)
    ? req.query.status
    : '';
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 15)));
  const offset = (page - 1) * pageSize;

  const whereParts = ['rk.channel_id = ?'];
  const args: Array<string | number> = [channel.id];

  if (statusFilter) {
    whereParts.push('rk.status = ?');
    args.push(statusFilter);
  }
  if (search) {
    whereParts.push('(LOWER(rk.alias) LIKE ? OR LOWER(rk.provider_slug) LIKE ? OR LOWER(rk.assigned_model) LIKE ? OR LOWER(rk.masked_key) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }

  const whereSql = whereParts.join(' AND ');
  const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM relay_keys rk WHERE ${whereSql}`).get(...args) as { cnt: number };

  const rows = db
    .prepare(`
      SELECT rk.*, c.name as channel_name, u.full_name as owner_name, u.email as owner_email
      FROM relay_keys rk
      JOIN channels c ON c.id = rk.channel_id
      JOIN users u ON u.id = rk.user_id
      WHERE ${whereSql}
      ORDER BY rk.created_at DESC
      LIMIT ? OFFSET ?
    `)
    .all(...args, pageSize, offset) as Array<Record<string, unknown>>;

  sendRoleJson(req, res, {
    keys: rows.map((r) => mapKeyRow(r, isSuper)),
    total: countRow.cnt,
    page,
    pageSize,
  });
});

const singleKeySchema = z.object({
  alias: z.string().trim().min(2).max(80),
  apiKey: z.string().trim().min(8).max(512),
  relayBaseUrl: z.string().trim().min(8).max(240),
  providerSlug: z.string().trim().max(50).optional().default(''),
  assignedModel: z.string().trim().min(2).max(80).default('gemini-helium'),
});

app.post('/api/channels/:channelId/keys', requireAuth, (req: AuthedRequest, res) => {
  const channel = db.prepare('SELECT id, user_id, name FROM channels WHERE id = ?').get(req.params.channelId) as
    | { id: string; user_id: string; name: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const isSuper = req.user!.role === 'super_admin';
  if (channel.user_id !== req.user!.id && !isSuper) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const parsed = singleKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid relay key submission.' });
    return;
  }

  const urlCheck = validateRelayHttpsUrl(parsed.data.relayBaseUrl);
  if (!urlCheck.valid) {
    res.status(400).json({ error: urlCheck.error });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const slug = suggestProviderSlug(parsed.data.providerSlug || parsed.data.alias);
  const masked = maskSecret(parsed.data.apiKey);
  const encrypted = encryptSecret(parsed.data.apiKey);

  db.prepare(`
    INSERT INTO relay_keys (
      id, channel_id, user_id, alias, provider_slug, masked_key, raw_key_enc,
      relay_base_url, assigned_model, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    id,
    channel.id,
    channel.user_id,
    parsed.data.alias,
    slug,
    masked,
    encrypted,
    urlCheck.url!.toString(),
    parsed.data.assignedModel,
    now
  );

  // Strict white-label user notification
  createNotification(
    crypto.randomUUID(),
    channel.user_id,
    'API Key Submitted for Review',
    'Your API key has been submitted. Please wait for Admin approval before it is activated on the AI Gateway.',
    'warning'
  );

  // Notify super_admin if submitted by another user
  if (!isSuper) {
    const admins = db.prepare("SELECT id FROM users WHERE role = 'super_admin'").all() as Array<{ id: string }>;
    for (const admin of admins) {
      createNotification(
        crypto.randomUUID(),
        admin.id,
        'Pending Relay Key Approval',
        `${req.user!.fullName} submitted "${parsed.data.alias}" (${masked}) in channel "${channel.name}".`,
        'info'
      );
    }
  }

  sendRoleJson(
    req,
    res,
    {
      message: 'Your API key has been submitted. Please wait for Admin approval before it is activated on the AI Gateway.',
      key: {
        id,
        channelId: channel.id,
        channelName: channel.name,
        userId: channel.user_id,
        alias: parsed.data.alias,
        providerSlug: slug,
        maskedKey: masked,
        relayBaseUrl: urlCheck.url!.toString(),
        assignedModel: parsed.data.assignedModel,
        status: 'pending',
        rejectionReason: null,
        requestsCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        estimatedCostUsd: 0,
        createdAt: now,
      },
    },
    201
  );
});

const bulkKeySchema = z.object({
  defaultRelayUrl: z.string().trim().min(8).max(240),
  defaultModel: z.string().trim().min(2).max(80).default('gemini-helium'),
  entries: z
    .array(
      z.object({
        alias: z.string().trim().max(80).optional().default(''),
        apiKey: z.string().trim().min(6).max(512),
        relayBaseUrl: z.string().trim().max(240).optional().default(''),
        providerSlug: z.string().trim().max(50).optional().default(''),
        assignedModel: z.string().trim().max(80).optional().default(''),
      })
    )
    .min(1)
    .max(500),
});

app.post('/api/channels/:channelId/keys/bulk', requireAuth, (req: AuthedRequest, res) => {
  const channel = db.prepare('SELECT id, user_id, name FROM channels WHERE id = ?').get(req.params.channelId) as
    | { id: string; user_id: string; name: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const isSuper = req.user!.role === 'super_admin';
  if (channel.user_id !== req.user!.id && !isSuper) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const parsed = bulkKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk import payload.' });
    return;
  }

  const fallbackCheck = validateRelayHttpsUrl(parsed.data.defaultRelayUrl);
  if (!fallbackCheck.valid) {
    res.status(400).json({ error: `Default Relay URL: ${fallbackCheck.error}` });
    return;
  }

  let imported = 0;
  let skipped = 0;
  const errors: string[] = [];
  const now = new Date().toISOString();

  const insertStmt = db.prepare(`
    INSERT INTO relay_keys (
      id, channel_id, user_id, alias, provider_slug, masked_key, raw_key_enc,
      relay_base_url, assigned_model, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `);

  db.exec('BEGIN IMMEDIATE;');
  try {
    parsed.data.entries.forEach((entry, idx) => {
      const targetUrl = entry.relayBaseUrl?.trim() || fallbackCheck.url!.toString();
      const check = validateRelayHttpsUrl(targetUrl);
      if (!check.valid) {
        skipped++;
        if (errors.length < 5) errors.push(`Row ${idx + 1}: ${check.error}`);
        return;
      }
      const alias = entry.alias?.trim() || `Key-${String(idx + 1).padStart(3, '0')}`;
      const slug = suggestProviderSlug(entry.providerSlug || alias);
      const masked = maskSecret(entry.apiKey);
      const encrypted = encryptSecret(entry.apiKey);
      const model = entry.assignedModel?.trim() || parsed.data.defaultModel;

      insertStmt.run(
        crypto.randomUUID(),
        channel.id,
        channel.user_id,
        alias,
        slug,
        masked,
        encrypted,
        check.url!.toString(),
        model,
        now
      );
      imported++;
    });
    db.exec('COMMIT;');
  } catch {
    db.exec('ROLLBACK;');
    res.status(500).json({ error: 'Bulk import failed due to a database error.' });
    return;
  }

  if (imported > 0) {
    createNotification(
      crypto.randomUUID(),
      channel.user_id,
      'Bulk Keys Submitted for Review',
      `${imported} API key${imported === 1 ? '' : 's'} submitted to "${channel.name}". Please wait for Admin approval before activation on the AI Gateway.`,
      'warning'
    );
  }

  sendRoleJson(req, res, {
    imported,
    skipped,
    errors,
    message:
      imported > 0
        ? `${imported} API key${imported === 1 ? '' : 's'} submitted. Please wait for Admin approval before they are activated on the AI Gateway.`
        : 'No keys were imported.',
  });
});

app.post('/api/keys/:id/test', requireAuth, async (req: AuthedRequest, res) => {
  const keyRow = db
    .prepare('SELECT id, user_id, relay_base_url FROM relay_keys WHERE id = ?')
    .get(req.params.id) as { id: string; user_id: string; relay_base_url: string } | undefined;
  if (!keyRow) {
    res.status(404).json({ error: 'Key not found.' });
    return;
  }
  if (keyRow.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const ping = await pingRelayHttps(keyRow.relay_base_url);
  const now = new Date().toISOString();
  const statusText = ping.reachable ? `Reachable (HTTP ${ping.statusCode})` : `Unreachable (${ping.statusCode || 'ERR'})`;
  db.prepare('UPDATE relay_keys SET last_test_status = ?, last_test_at = ? WHERE id = ?').run(statusText, now, keyRow.id);

  sendRoleJson(req, res, {
    reachable: ping.reachable,
    statusCode: ping.statusCode,
    statusText,
    detail: ping.detail,
    checkedAt: now,
  });
});

app.delete('/api/keys/:id', requireAuth, (req: AuthedRequest, res) => {
  const keyRow = db.prepare('SELECT id, user_id FROM relay_keys WHERE id = ?').get(req.params.id) as
    | { id: string; user_id: string }
    | undefined;
  if (!keyRow) {
    res.status(404).json({ error: 'Key not found.' });
    return;
  }
  if (keyRow.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  db.prepare('DELETE FROM relay_keys WHERE id = ?').run(keyRow.id);
  res.json({ ok: true });
});

// ---------- Real Usage & Consumption (Synced from Cloudflare AI Gateway) ----------
app.post('/api/usage/sync', requireAuth, async (req: AuthedRequest, res) => {
  const isSuper = req.user!.role === 'super_admin';
  const days = Math.min(90, Math.max(7, Number(req.body?.days || 30)));
  const sync = await syncCloudflareGatewayUsage(days, true);
  if (!sync.configured) {
    sendRoleJson(req, res, {
      ok: false,
      configured: false,
      note: isSuper
        ? sync.note
        : 'Live usage sync is not yet available. Contact your administrator if metrics appear empty.',
    });
    return;
  }
  sendRoleJson(req, res, {
    ok: sync.ok,
    configured: true,
    fetchedCount: sync.fetchedCount,
    insertedCount: sync.insertedCount,
    lastSyncedAt: sync.lastSyncedAt,
    note: isSuper
      ? sync.note
      : sync.ok
      ? `Synced latest usage data (${sync.insertedCount} new records).`
      : 'Unable to refresh live usage right now. Please try again shortly.',
    error: isSuper ? sync.error : undefined,
  });
});

app.get('/api/usage', requireAuth, async (req: AuthedRequest, res) => {
  const isSuper = req.user!.role === 'super_admin';
  const days = Math.min(90, Math.max(7, Number(req.query.days || 14)));
  const filterUserId = isSuper && typeof req.query.userId === 'string' && req.query.userId !== 'all'
    ? req.query.userId
    : null;

  // Automatically sync live logs from Cloudflare AI Gateway (throttled to 20s)
  const syncResult = await syncCloudflareGatewayUsage(days, false);
  const cfConfigured = isCloudflareConfigured();

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days + 1);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  const whereParts = ['l.date >= ?'];
  const args: string[] = [cutoffStr];

  if (!isSuper) {
    whereParts.push('l.user_id = ?');
    args.push(req.user!.id);
  } else if (filterUserId) {
    whereParts.push('l.user_id = ?');
    args.push(filterUserId);
  }
  const whereSql = whereParts.join(' AND ');

  const summaryRow = db
    .prepare(`
      SELECT COUNT(*) as requests,
             COALESCE(SUM(l.tokens_in), 0) as input_tokens,
             COALESCE(SUM(l.tokens_out), 0) as output_tokens,
             COALESCE(SUM(l.cached_tokens), 0) as cached_tokens,
             COALESCE(SUM(l.cost_usd), 0) as cost_usd
      FROM cf_usage_logs l
      WHERE ${whereSql}
    `)
    .get(...args) as {
    requests: number;
    input_tokens: number;
    output_tokens: number;
    cached_tokens: number;
    cost_usd: number;
  };

  const dailyRows = db
    .prepare(`
      SELECT l.date,
             COUNT(*) as requests,
             SUM(l.tokens_in) as input_tokens,
             SUM(l.tokens_out) as output_tokens,
             SUM(l.cached_tokens) as cached_tokens,
             SUM(l.cost_usd) as cost_usd
      FROM cf_usage_logs l
      WHERE ${whereSql}
      GROUP BY l.date
      ORDER BY l.date ASC
    `)
    .all(...args) as Array<{
    date: string;
    requests: number;
    input_tokens: number;
    output_tokens: number;
    cached_tokens: number;
    cost_usd: number;
  }>;

  const totalTokens = summaryRow.input_tokens + summaryRow.output_tokens;

  const byChannelRaw = db
    .prepare(`
      SELECT COALESCE(c.name, 'Direct Gateway Traffic') as label,
             COALESCE(c.environment, 'gateway') as sublabel,
             COUNT(*) as requests,
             SUM(l.tokens_in + l.tokens_out) as tokens,
             SUM(l.cost_usd) as cost_usd
      FROM cf_usage_logs l
      LEFT JOIN channels c ON c.id = l.channel_id
      WHERE ${whereSql}
      GROUP BY COALESCE(c.id, 'direct')
      ORDER BY tokens DESC
      LIMIT 8
    `)
    .all(...args) as Array<{ label: string; sublabel: string; requests: number; tokens: number; cost_usd: number }>;

  const byModelRaw = db
    .prepare(`
      SELECT l.model as label,
             COUNT(*) as requests,
             SUM(l.tokens_in + l.tokens_out) as tokens,
             SUM(l.cost_usd) as cost_usd
      FROM cf_usage_logs l
      WHERE ${whereSql}
      GROUP BY l.model
      ORDER BY tokens DESC
      LIMIT 8
    `)
    .all(...args) as Array<{ label: string; requests: number; tokens: number; cost_usd: number }>;

  const byKeyRaw = db
    .prepare(`
      SELECT COALESCE(rk.alias, l.provider) as label,
             COALESCE(rk.masked_key, 'Gateway direct') as sublabel,
             COUNT(*) as requests,
             SUM(l.tokens_in + l.tokens_out) as tokens,
             SUM(l.cost_usd) as cost_usd
      FROM cf_usage_logs l
      LEFT JOIN relay_keys rk ON rk.id = l.key_id
      WHERE ${whereSql}
      GROUP BY COALESCE(l.key_id, l.provider)
      ORDER BY tokens DESC
      LIMIT 12
    `)
    .all(...args) as Array<{ label: string; sublabel: string; requests: number; tokens: number; cost_usd: number }>;

  const activeScopeWhere = !isSuper ? 'WHERE user_id = ?' : filterUserId ? 'WHERE user_id = ?' : '';
  const activeScopeArgs = !isSuper ? [req.user!.id] : filterUserId ? [filterUserId] : [];
  const activeKeysCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM relay_keys ${activeScopeWhere ? `${activeScopeWhere} AND` : 'WHERE'} status = 'active'`)
    .get(...activeScopeArgs) as { cnt: number };
  const activeChannelsCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM channels ${activeScopeWhere}`)
    .get(...activeScopeArgs) as { cnt: number };

  const liveNote = isSuper
    ? syncResult.note
    : cfConfigured
    ? 'Live telemetry synced from your AI Gateway channels and active keys.'
    : 'Real usage metrics will appear here automatically once the AI Gateway is connected.';

  const payload: Record<string, unknown> = {
    sourceLabel: isSuper ? 'Global Cloudflare AI Gateway Usage' : 'Platform Usage & Consumption',
    telemetryMode: liveNote,
    rangeDays: days,
    cfConfigured,
    lastSyncedAt: syncResult.lastSyncedAt || getLastUsageSyncAt(),
    syncError: isSuper ? syncResult.error ?? null : null,
    summary: {
      totalRequests: summaryRow.requests,
      totalTokens,
      inputTokens: summaryRow.input_tokens,
      outputTokens: summaryRow.output_tokens,
      cachedTokens: summaryRow.cached_tokens,
      estimatedCostUsd: Number(summaryRow.cost_usd.toFixed(2)),
      activeKeys: activeKeysCount.cnt,
      activeChannels: activeChannelsCount.cnt,
    },
    daily: dailyRows.map((d) => ({
      date: d.date,
      requests: d.requests,
      inputTokens: d.input_tokens,
      outputTokens: d.output_tokens,
      cachedTokens: d.cached_tokens,
      totalTokens: d.input_tokens + d.output_tokens,
      costUsd: Number(d.cost_usd.toFixed(4)),
    })),
    byChannel: byChannelRaw.map((r) => ({
      label: r.label,
      sublabel: r.sublabel,
      requests: r.requests,
      totalTokens: r.tokens,
      costUsd: Number(r.cost_usd.toFixed(4)),
      sharePct: totalTokens > 0 ? Math.round((r.tokens / totalTokens) * 100) : 0,
    })),
    byModel: byModelRaw.map((r) => ({
      label: r.label,
      requests: r.requests,
      totalTokens: r.tokens,
      costUsd: Number(r.cost_usd.toFixed(4)),
      sharePct: totalTokens > 0 ? Math.round((r.tokens / totalTokens) * 100) : 0,
    })),
    byKey: byKeyRaw.map((r) => ({
      label: r.label,
      sublabel: r.sublabel,
      requests: r.requests,
      totalTokens: r.tokens,
      costUsd: Number(r.cost_usd.toFixed(4)),
      sharePct: totalTokens > 0 ? Math.round((r.tokens / totalTokens) * 100) : 0,
    })),
  };

  if (isSuper) {
    const users = db.prepare('SELECT id, full_name, email FROM users ORDER BY created_at ASC').all() as Array<{
      id: string;
      full_name: string;
      email: string;
    }>;
    payload.users = users.map((u) => ({ id: u.id, fullName: u.full_name, email: u.email }));
  }

  sendRoleJson(req, res, payload);
});

// ---------- Gemini AI Agent ----------
app.get('/api/agent/history', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT id, role, model, content, tool_trace_json, created_at
      FROM agent_messages
      WHERE user_id = ?
      ORDER BY created_at ASC
      LIMIT 60
    `)
    .all(req.user!.id) as Array<{
    id: string;
    role: 'user' | 'assistant';
    model: string;
    content: string;
    tool_trace_json: string | null;
    created_at: string;
  }>;

  sendRoleJson(req, res, {
    messages: rows.map((r) => ({
      id: r.id,
      role: r.role,
      model: r.model,
      content: r.content,
      toolTrace: r.tool_trace_json ? JSON.parse(r.tool_trace_json) : undefined,
      createdAt: r.created_at,
    })),
  });
});

app.delete('/api/agent/history', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM agent_messages WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

const agentChatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  model: z.string().trim().min(2).max(80).default('gemini-helium'),
});

app.post('/api/agent/chat', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = agentChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message cannot be empty.' });
    return;
  }

  const historyRows = db
    .prepare(`
      SELECT role, content
      FROM agent_messages
      WHERE user_id = ?
      ORDER BY created_at ASC
      LIMIT 16
    `)
    .all(req.user!.id) as Array<{ role: 'user' | 'assistant'; content: string }>;

  try {
    const result = await runAgentChat({
      user: req.user!,
      model: parsed.data.model,
      message: parsed.data.message,
      history: historyRows,
    });

    const now = new Date().toISOString();
    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();

    db.prepare(`
      INSERT INTO agent_messages (id, user_id, role, model, content, tool_trace_json, created_at)
      VALUES (?, ?, 'user', ?, ?, NULL, ?)
    `).run(userMsgId, req.user!.id, parsed.data.model, parsed.data.message, now);

    db.prepare(`
      INSERT INTO agent_messages (id, user_id, role, model, content, tool_trace_json, created_at)
      VALUES (?, ?, 'assistant', ?, ?, ?, ?)
    `).run(
      assistantMsgId,
      req.user!.id,
      result.modelUsed,
      result.reply,
      result.toolTrace.length > 0 ? JSON.stringify(result.toolTrace) : null,
      new Date(Date.now() + 1).toISOString()
    );

    sendRoleJson(req, res, {
      userMessage: {
        id: userMsgId,
        role: 'user',
        model: parsed.data.model,
        content: parsed.data.message,
        createdAt: now,
      },
      assistantMessage: {
        id: assistantMsgId,
        role: 'assistant',
        model: result.modelUsed,
        content: result.reply,
        toolTrace: result.toolTrace,
        createdAt: new Date(Date.now() + 1).toISOString(),
      },
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Agent request failed.';
    const safeMsg = req.user!.role === 'super_admin' ? rawMsg : stripVendorTerms(rawMsg);
    if (safeMsg.includes('RESOURCE_EXHAUSTED') || safeMsg.includes('429')) {
      res.status(429).json({
        error: `Model "${parsed.data.model}" reached quota or requires a billing-enabled API key in Settings > Secrets. Try switching to gemini-helium.`,
      });
      return;
    }
    if (safeMsg.includes('API_KEY_INVALID') || safeMsg.includes('GEMINI_API_KEY')) {
      res.status(400).json({
        error: 'Gemini API key is missing or invalid. Please check Settings > Secrets.',
      });
      return;
    }
    res.status(502).json({ error: safeMsg });
  }
});

// ---------- Super Admin: Users ----------
app.get('/api/admin/users', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT u.id, u.full_name, u.email, u.role, u.status, u.created_at,
             (SELECT COUNT(*) FROM relay_keys rk WHERE rk.user_id = u.id AND rk.status = 'pending') as pending_keys,
             (SELECT COUNT(*) FROM relay_keys rk WHERE rk.user_id = u.id AND rk.status = 'active') as active_keys,
             (SELECT COUNT(*) FROM relay_keys rk WHERE rk.user_id = u.id) as total_keys,
             (SELECT COUNT(*) FROM channels c WHERE c.user_id = u.id) as channel_count
      FROM users u
      ORDER BY u.created_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      email: r.email,
      role: r.role,
      status: r.status,
      createdAt: r.created_at,
      pendingKeyCount: Number(r.pending_keys || 0),
      activeKeyCount: Number(r.active_keys || 0),
      totalKeyCount: Number(r.total_keys || 0),
      channelCount: Number(r.channel_count || 0),
    })),
  });
});

const createUserSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().max(128).optional().default(''),
  role: z.enum(['user', 'admin']).default('user'),
});

app.post('/api/admin/users', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user fields.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const password = parsed.data.password.trim().length >= 8 ? parsed.data.password.trim() : generateStrongPassword(16);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, full_name, email, password_hash, role, status, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
  `).run(id, parsed.data.fullName, email, hashPassword(password), parsed.data.role, req.user!.id, now);

  // Give the approved user a clean starter channel
  db.prepare(`
    INSERT INTO channels (id, user_id, name, description, environment, default_model, created_at)
    VALUES (?, ?, 'Default Channel', 'Starter channel for API keys.', 'production', 'gemini-helium', ?)
  `).run(crypto.randomUUID(), id, now);

  createNotification(
    crypto.randomUUID(),
    id,
    'Welcome to AI Gateway Hub',
    'Your workspace is active. Create channels, submit API keys for approval, and monitor your Platform Usage.',
    'success'
  );

  // Completely white-labeled shareable access details
  res.status(201).json({
    user: {
      id,
      fullName: parsed.data.fullName,
      email,
      role: parsed.data.role,
      status: 'active',
      createdAt: now,
      pendingKeyCount: 0,
      activeKeyCount: 0,
      totalKeyCount: 0,
      channelCount: 1,
    },
    shareableAccess: {
      loginUrl: getAppLoginUrl(req),
      fullName: parsed.data.fullName,
      email,
      password,
      role: parsed.data.role,
    },
  });
});

app.patch('/api/admin/users/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const target = db.prepare('SELECT id, role, status FROM users WHERE id = ?').get(req.params.id) as
    | { id: string; role: UserRole; status: 'active' | 'suspended' }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'super_admin') {
    res.status(400).json({ error: 'Cannot suspend the Super Admin account.' });
    return;
  }
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, target.id);
  if (status === 'suspended') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  }
  res.json({ ok: true, status });
});

app.delete('/api/admin/users/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(req.params.id) as
    | { id: string; role: UserRole }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'super_admin') {
    res.status(400).json({ error: 'Cannot delete the Super Admin account.' });
    return;
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  res.json({ ok: true });
});

// ---------- Super Admin: Cloudflare Settings & Permission Checker ----------
app.get('/api/admin/cloudflare/config', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res) => {
  const cfg = getCfConfigRow();
  const video = getAppSettings();
  res.json({
    accountId: cfg.account_id,
    gatewayId: cfg.gateway_id,
    adminTokenMasked: cfg.admin_token_masked,
    hasAdminToken: Boolean(cfg.admin_token_enc),
    runtimeTokenMasked: cfg.runtime_token_masked,
    hasRuntimeToken: Boolean(cfg.runtime_token_enc),
    defaultRelayUrl: cfg.default_relay_url,
    defaultProviderSlug: cfg.default_provider_slug || 'custom-relay',
    lastVerifiedAt: cfg.last_verified_at,
    checklist: getChecklist(),
    encryptionPersistent: isEncryptionPersistent,
    videoUrl: video.videoUrl,
    videoTitle: video.videoTitle,
  });
});

const cfConfigSchema = z.object({
  accountId: z.string().trim().max(80).optional(),
  gatewayId: z.string().trim().max(80).optional(),
  adminToken: z.string().trim().max(512).optional(),
  runtimeToken: z.string().trim().max(512).optional(),
  defaultRelayUrl: z.string().trim().max(240).optional(),
  defaultProviderSlug: z.string().trim().max(50).optional(),
  videoUrl: z.string().trim().max(500).optional(),
  videoTitle: z.string().trim().max(120).optional(),
});

app.put('/api/admin/cloudflare/config', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const parsed = cfConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid configuration fields.' });
    return;
  }

  if (parsed.data.defaultRelayUrl) {
    const check = validateRelayHttpsUrl(parsed.data.defaultRelayUrl);
    if (!check.valid) {
      res.status(400).json({ error: `Default Relay URL: ${check.error}` });
      return;
    }
  }

  if (parsed.data.videoUrl !== undefined) {
    const vCheck = validateVideoUrl(parsed.data.videoUrl);
    if (!vCheck.valid) {
      res.status(400).json({ error: vCheck.error });
      return;
    }
  }

  const current = getCfConfigRow();
  const now = new Date().toISOString();

  const nextAdminEnc = parsed.data.adminToken ? encryptSecret(parsed.data.adminToken) : current.admin_token_enc;
  const nextAdminMask = parsed.data.adminToken ? maskSecret(parsed.data.adminToken) : current.admin_token_masked;
  const nextRuntimeEnc = parsed.data.runtimeToken ? encryptSecret(parsed.data.runtimeToken) : current.runtime_token_enc;
  const nextRuntimeMask = parsed.data.runtimeToken ? maskSecret(parsed.data.runtimeToken) : current.runtime_token_masked;

  db.prepare(`
    UPDATE cloudflare_config
    SET account_id = ?,
        gateway_id = ?,
        admin_token_enc = ?,
        admin_token_masked = ?,
        runtime_token_enc = ?,
        runtime_token_masked = ?,
        default_relay_url = ?,
        default_provider_slug = ?,
        updated_at = ?
    WHERE id = 1
  `).run(
    parsed.data.accountId ?? current.account_id,
    parsed.data.gatewayId ?? current.gateway_id,
    nextAdminEnc,
    nextAdminMask,
    nextRuntimeEnc,
    nextRuntimeMask,
    parsed.data.defaultRelayUrl ?? current.default_relay_url,
    suggestProviderSlug(parsed.data.defaultProviderSlug ?? current.default_provider_slug),
    now
  );

  if (parsed.data.videoUrl !== undefined || parsed.data.videoTitle !== undefined) {
    const curVid = getAppSettings();
    db.prepare(`
      UPDATE app_settings
      SET video_url = ?, video_title = ?, updated_at = ?
      WHERE id = 1
    `).run(parsed.data.videoUrl ?? curVid.videoUrl, parsed.data.videoTitle ?? curVid.videoTitle, now);
  }

  res.json({
    ok: true,
    adminTokenMasked: nextAdminMask,
    hasAdminToken: Boolean(nextAdminEnc),
    runtimeTokenMasked: nextRuntimeMask,
    hasRuntimeToken: Boolean(nextRuntimeEnc),
  });
});

app.post('/api/admin/cloudflare/verify', requireAuth, requireSuperAdmin, async (_req: AuthedRequest, res) => {
  const checklist = await runCloudflarePermissionAudit();
  const passedCount = checklist.filter((i) => i.passed === true).length;
  res.json({
    checklist,
    passedCount,
    totalCount: checklist.length,
    verifiedAt: new Date().toISOString(),
  });
});

// ---------- Super Admin: User Account Key Approvals ----------
app.get('/api/admin/users/:id/keys', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT rk.*, c.name as channel_name, u.full_name as owner_name, u.email as owner_email
      FROM relay_keys rk
      JOIN channels c ON c.id = rk.channel_id
      JOIN users u ON u.id = rk.user_id
      WHERE rk.user_id = ?
      ORDER BY
        CASE rk.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
        rk.created_at DESC
    `)
    .all(req.params.id) as Array<Record<string, unknown>>;

  res.json({ keys: rows.map((r) => mapKeyRow(r, true)) });
});

app.get('/api/admin/keys/all', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT rk.*, c.name as channel_name, u.full_name as owner_name, u.email as owner_email
      FROM relay_keys rk
      JOIN channels c ON c.id = rk.channel_id
      JOIN users u ON u.id = rk.user_id
      ORDER BY
        CASE rk.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
        rk.created_at DESC
      LIMIT 200
    `)
    .all() as Array<Record<string, unknown>>;

  res.json({ keys: rows.map((r) => mapKeyRow(r, true)) });
});

app.post('/api/admin/keys/:id/approve', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const keyRow = db
    .prepare(`
      SELECT rk.*, u.full_name as owner_name, u.email as owner_email
      FROM relay_keys rk
      JOIN users u ON u.id = rk.user_id
      WHERE rk.id = ?
    `)
    .get(req.params.id) as Record<string, unknown> | undefined;

  if (!keyRow) {
    res.status(404).json({ error: 'Relay key not found.' });
    return;
  }

  const rawKey = decryptSecret(String(keyRow.raw_key_enc || ''));
  if (!rawKey) {
    res.status(400).json({
      error: 'Stored key could not be decrypted (server encryption key may have changed since submission). Please ask the user to resubmit.',
    });
    return;
  }

  const model = typeof req.body?.model === 'string' && req.body.model.trim() ? req.body.model.trim() : 'gemini-helium';
  const checklist = getChecklist();
  const requiredIds = ['token_valid', 'account_verified', 'gateway_read', 'gateway_edit', 'secrets_store_edit', 'gateway_run'];
  const missing = checklist.filter((item) => requiredIds.includes(item.id) && item.passed !== true);

  const steps: Array<{ step: string; detail: string; status: 'success' | 'error'; timestamp: string }> = [];
  const pushStep = (step: string, detail: string, status: 'success' | 'error') => {
    steps.push({ step, detail, status, timestamp: new Date().toISOString() });
  };

  pushStep(
    'Initializing BYOK connection',
    `Preparing connection for "${String(keyRow.alias)}" (${String(keyRow.masked_key)}) owned by ${String(keyRow.owner_name)}.`,
    'success'
  );

  if (missing.length > 0) {
    pushStep(
      'Permission Audit Gate',
      `Missing ${missing.length} required green check${missing.length === 1 ? '' : 's'}: ${missing.map((m) => m.label).join(', ')}.`,
      'error'
    );
    db.prepare(`
      INSERT INTO approval_logs (id, key_id, admin_id, steps_json, final_status, created_at)
      VALUES (?, ?, ?, ?, 'blocked_permissions', ?)
    `).run(crypto.randomUUID(), String(keyRow.id), req.user!.id, JSON.stringify(steps), new Date().toISOString());

    res.status(400).json({
      error: 'Complete the Cloudflare Permissions Checklist (all 6 core permissions must be green) before approving keys.',
      steps,
    });
    return;
  }

  pushStep('Permission Audit Gate', 'All 6 core Cloudflare AI Gateway & Secrets Store permissions verified.', 'success');

  const bindResult = await bindKeyToCloudflareGateway({
    alias: String(keyRow.alias),
    providerSlug: String(keyRow.provider_slug),
    relayBaseUrl: String(keyRow.relay_base_url),
    rawKey,
  });

  steps.push(...bindResult.steps);

  if (!bindResult.ok) {
    db.prepare(`
      INSERT INTO approval_logs (id, key_id, admin_id, steps_json, final_status, created_at)
      VALUES (?, ?, ?, ?, 'failed', ?)
    `).run(crypto.randomUUID(), String(keyRow.id), req.user!.id, JSON.stringify(steps), new Date().toISOString());

    res.status(502).json({
      error: bindResult.errorMessage || 'Cloudflare BYOK binding failed.',
      steps,
    });
    return;
  }

  const cfg = getCfConfigRow();
  const agentNote = await generateApprovalAgentNote({
    alias: String(keyRow.alias),
    providerSlug: String(keyRow.provider_slug),
    maskedKey: String(keyRow.masked_key),
    relayBaseUrl: String(keyRow.relay_base_url),
    gatewayId: cfg.gateway_id,
    secretName: bindResult.secretName,
    model,
  });

  pushStep('Gemini AI Agent Orchestration Complete', agentNote, 'success');

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE relay_keys
    SET status = 'active',
        cf_secret_name = ?,
        cf_provider_registered = 1,
        rejection_reason = NULL,
        approved_by = ?,
        approved_at = ?
    WHERE id = ?
  `).run(bindResult.secretName, req.user!.id, now, String(keyRow.id));

  // Mark BYOK checklist item green automatically
  const updatedChecklist = getChecklist().map((item) =>
    item.id === 'byok_key_linked'
      ? {
          ...item,
          passed: true,
          source: 'live' as const,
          hint: `Latest approved key "${String(keyRow.alias)}" bound to gateway "${cfg.gateway_id}".`,
          checkedAt: now,
        }
      : item
  );
  db.prepare('UPDATE cloudflare_config SET checklist_json = ?, updated_at = ? WHERE id = 1').run(
    JSON.stringify(updatedChecklist),
    now
  );

  db.prepare(`
    INSERT INTO approval_logs (id, key_id, admin_id, steps_json, final_status, created_at)
    VALUES (?, ?, ?, ?, 'active', ?)
  `).run(crypto.randomUUID(), String(keyRow.id), req.user!.id, JSON.stringify(steps), now);

  // Strict white-label notification to the owning user
  createNotification(
    crypto.randomUUID(),
    String(keyRow.user_id),
    'API Key Connected & Active',
    `Your key "${String(keyRow.alias)}" is now connected and active.`,
    'success'
  );

  res.json({
    ok: true,
    status: 'active',
    secretName: bindResult.secretName,
    agentSummary: agentNote,
    steps,
  });
});

app.post('/api/admin/keys/:id/reject', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const keyRow = db
    .prepare('SELECT id, user_id, alias FROM relay_keys WHERE id = ?')
    .get(req.params.id) as { id: string; user_id: string; alias: string } | undefined;
  if (!keyRow) {
    res.status(404).json({ error: 'Relay key not found.' });
    return;
  }
  const rawReason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim().slice(0, 240)
    : 'Key did not meet gateway verification requirements.';
  const whiteLabelReason = stripVendorTerms(rawReason);

  db.prepare("UPDATE relay_keys SET status = 'rejected', rejection_reason = ? WHERE id = ?").run(
    whiteLabelReason,
    keyRow.id
  );

  createNotification(
    crypto.randomUUID(),
    keyRow.user_id,
    'API Key Request Rejected',
    `Your key "${keyRow.alias}" could not be activated: ${whiteLabelReason}`,
    'warning'
  );

  res.json({ ok: true, status: 'rejected', reason: whiteLabelReason });
});

// Keep API 404 clean JSON
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------- Vite / Static Serving ----------
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Gateway Hub server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

// Silence unused import warning if DEFAULT_CHECKLIST is only used indirectly
void DEFAULT_CHECKLIST;
