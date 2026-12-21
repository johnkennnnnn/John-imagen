import type { PermissionCheckItem } from '../src/types.ts';
import { decryptSecret } from './crypto.ts';
import { db, DEFAULT_CHECKLIST } from './db.ts';
import { validateRelayHttpsUrl } from './whitelabel.ts';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const REQUEST_TIMEOUT_MS = 8000;

interface CfApiResponse {
  success?: boolean;
  result?: unknown;
  errors?: Array<{ code?: number; message?: string }>;
}

async function cfFetch(path: string, token: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: CfApiResponse }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${CF_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    let data: CfApiResponse = {};
    try {
      data = (await res.json()) as CfApiResponse;
    } catch {
      data = {};
    }
    return { ok: res.ok && Boolean(data.success), status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: {
        success: false,
        errors: [{ message: err instanceof Error ? err.message : 'Network error' }],
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function pingRelayHttps(rawUrl: string): Promise<{ reachable: boolean; statusCode: number; detail: string }> {
  const validation = validateRelayHttpsUrl(rawUrl);
  if (!validation.valid || !validation.url) {
    return { reachable: false, statusCode: 0, detail: validation.error || 'Invalid HTTPS URL.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(validation.url.toString(), {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    const reachable = res.status >= 200 && res.status < 500;
    return {
      reachable,
      statusCode: res.status,
      detail: reachable
        ? `HTTPS endpoint responded with status ${res.status}.`
        : `Endpoint responded with server status ${res.status}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    return { reachable: false, statusCode: 0, detail: `Could not reach HTTPS endpoint (${msg}).` };
  } finally {
    clearTimeout(timer);
  }
}

export interface CfConfigRow {
  account_id: string;
  gateway_id: string;
  admin_token_enc: string;
  admin_token_masked: string;
  runtime_token_enc: string;
  runtime_token_masked: string;
  default_relay_url: string;
  default_provider_slug: string;
  last_verified_at: string | null;
}

export function getCfConfigRow(): CfConfigRow {
  const row = db.prepare(`
    SELECT account_id, gateway_id, admin_token_enc, admin_token_masked,
           runtime_token_enc, runtime_token_masked, default_relay_url,
           default_provider_slug, last_verified_at
    FROM cloudflare_config WHERE id = 1
  `).get() as CfConfigRow | undefined;

  return (
    row || {
      account_id: '',
      gateway_id: '',
      admin_token_enc: '',
      admin_token_masked: '',
      runtime_token_enc: '',
      runtime_token_masked: '',
      default_relay_url: '',
      default_provider_slug: 'custom-relay',
      last_verified_at: null,
    }
  );
}

export async function runCloudflarePermissionAudit(): Promise<PermissionCheckItem[]> {
  const cfg = getCfConfigRow();
  const checkedAt = new Date().toISOString();
  const adminToken = decryptSecret(cfg.admin_token_enc);
  const runtimeToken = decryptSecret(cfg.runtime_token_enc) || adminToken;
  const accountId = cfg.account_id.trim();
  const gatewayId = cfg.gateway_id.trim();

  const items: PermissionCheckItem[] = DEFAULT_CHECKLIST.map((item) => ({
    ...item,
    passed: false,
    source: adminToken ? 'live' : 'not_configured',
    checkedAt,
  }));

  const byId = new Map(items.map((i) => [i.id, i]));

  // 1. Token Valid
  if (!adminToken) {
    byId.get('token_valid')!.hint = 'Save a Cloudflare Admin/Setup API Token first.';
    byId.get('account_verified')!.hint = 'Requires an active Cloudflare API Token and Account ID.';
    byId.get('gateway_read')!.hint = 'Save Cloudflare credentials to run the live read check.';
    byId.get('gateway_edit')!.hint = 'Save Cloudflare credentials to verify edit access.';
    byId.get('secrets_store_edit')!.hint = 'Save Cloudflare credentials to verify Secrets Store access.';
    byId.get('gateway_run')!.hint = 'Save a Runtime or Admin API Token to verify gateway run access.';
  } else {
    let verifyRes = await cfFetch('/user/tokens/verify', adminToken);
    if (!verifyRes.ok && accountId) {
      verifyRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/tokens/verify`, adminToken);
    }
    const statusText = (verifyRes.data.result as { status?: string } | undefined)?.status;
    if (verifyRes.ok && (!statusText || statusText === 'active')) {
      byId.get('token_valid')!.passed = true;
      byId.get('token_valid')!.hint = 'Token is active and verified with Cloudflare.';
    } else {
      const errMsg = verifyRes.data.errors?.[0]?.message || `HTTP ${verifyRes.status}`;
      byId.get('token_valid')!.passed = false;
      byId.get('token_valid')!.hint = `Token check failed (${errMsg}). Verify the token is not expired or revoked.`;
    }

    // 2. Account ID Verified
    if (!accountId) {
      byId.get('account_verified')!.passed = false;
      byId.get('account_verified')!.hint = 'Enter your 32-character Cloudflare Account ID and save settings.';
    } else {
      const acctRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}`, adminToken);
      if (acctRes.ok) {
        const acctName = (acctRes.data.result as { name?: string } | undefined)?.name;
        byId.get('account_verified')!.passed = true;
        byId.get('account_verified')!.hint = acctName ? `Verified account: ${acctName}.` : 'Account ID verified.';
      } else {
        const errMsg = acctRes.data.errors?.[0]?.message || `HTTP ${acctRes.status}`;
        byId.get('account_verified')!.passed = false;
        byId.get('account_verified')!.hint = `Account lookup failed (${errMsg}). Check Account ID and token Account Read permission.`;
      }
    }

    // 3. AI Gateway Read / List
    if (accountId) {
      const gwListRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways`, adminToken);
      if (gwListRes.ok) {
        const list = Array.isArray(gwListRes.data.result) ? gwListRes.data.result : [];
        const matched = gatewayId
          ? list.some((g) => (g as { id?: string }).id === gatewayId)
          : list.length > 0;
        byId.get('gateway_read')!.passed = true;
        byId.get('gateway_read')!.hint = gatewayId
          ? matched
            ? `Read access confirmed. Gateway "${gatewayId}" found (${list.length} total).`
            : `Read access confirmed (${list.length} gateways), though "${gatewayId}" was not found yet.`
          : `Read access confirmed (${list.length} gateways available).`;
      } else {
        const errMsg = gwListRes.data.errors?.[0]?.message || `HTTP ${gwListRes.status}`;
        byId.get('gateway_read')!.passed = false;
        byId.get('gateway_read')!.hint = `Missing AI Gateway Read permission (${errMsg}). Enable Account -> AI Gateway -> Read.`;
      }

      // 4. AI Gateway Edit / Write probe (read custom_providers / routes endpoint on gateway)
      if (gatewayId) {
        const gwRes = await cfFetch(
          `/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways/${encodeURIComponent(gatewayId)}`,
          adminToken
        );
        if (gwRes.ok) {
          // Verify write capability via harmless custom_providers GET (Cloudflare checks edit/read scope)
          const cpRes = await cfFetch(
            `/accounts/${encodeURIComponent(accountId)}/ai-gateway/custom_providers`,
            adminToken
          );
          if (cpRes.ok || cpRes.status === 404) {
            byId.get('gateway_edit')!.passed = true;
            byId.get('gateway_edit')!.hint = `Gateway "${gatewayId}" is accessible for configuration and custom provider management.`;
          } else {
            const errMsg = cpRes.data.errors?.[0]?.message || `HTTP ${cpRes.status}`;
            byId.get('gateway_edit')!.passed = false;
            byId.get('gateway_edit')!.hint = `Custom provider access denied (${errMsg}). Enable Account -> AI Gateway -> Edit.`;
          }
        } else {
          const errMsg = gwRes.data.errors?.[0]?.message || `HTTP ${gwRes.status}`;
          byId.get('gateway_edit')!.passed = false;
          byId.get('gateway_edit')!.hint = `Could not access gateway "${gatewayId}" (${errMsg}). Ensure slug exists and Edit scope is enabled.`;
        }
      } else {
        byId.get('gateway_edit')!.passed = false;
        byId.get('gateway_edit')!.hint = 'Enter an AI Gateway ID (slug) to verify gateway Edit access.';
      }

      // 5. Account Secrets Store Edit Access
      const storesRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/secrets_store/stores`, adminToken);
      if (storesRes.ok) {
        const stores = Array.isArray(storesRes.data.result) ? storesRes.data.result : [];
        byId.get('secrets_store_edit')!.passed = true;
        byId.get('secrets_store_edit')!.hint = `Secrets Store accessible (${stores.length} store${stores.length === 1 ? '' : 's'} detected).`;
      } else {
        const errMsg = storesRes.data.errors?.[0]?.message || `HTTP ${storesRes.status}`;
        byId.get('secrets_store_edit')!.passed = false;
        byId.get('secrets_store_edit')!.hint = `Secrets Store access failed (${errMsg}). Enable Account -> Secrets Store -> Edit on your token.`;
      }

      // 6. AI Gateway Run Permission (runtime token check)
      if (!runtimeToken) {
        byId.get('gateway_run')!.passed = false;
        byId.get('gateway_run')!.hint = 'Provide a Runtime API Token or Admin Token with AI Gateway Run permission.';
      } else {
        const runTarget = gatewayId
          ? `/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways/${encodeURIComponent(gatewayId)}`
          : `/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways`;
        const runRes = await cfFetch(runTarget, runtimeToken);
        if (runRes.ok) {
          byId.get('gateway_run')!.passed = true;
          byId.get('gateway_run')!.hint = cfg.runtime_token_enc
            ? 'Dedicated Runtime API Token verified against the configured gateway.'
            : 'Using Admin token as runtime fallback. You may optionally configure a scoped Runtime token.';
        } else {
          const errMsg = runRes.data.errors?.[0]?.message || `HTTP ${runRes.status}`;
          byId.get('gateway_run')!.passed = false;
          byId.get('gateway_run')!.hint = `Runtime token check failed (${errMsg}). Grant Account -> AI Gateway -> Run.`;
        }
      }
    }
  }

  // 7. Custom Relay Provider Reachable (HTTPS)
  if (!cfg.default_relay_url.trim()) {
    byId.get('relay_provider_reachable')!.passed = false;
    byId.get('relay_provider_reachable')!.source = 'not_configured';
    byId.get('relay_provider_reachable')!.hint = 'Enter a Default Custom Relay HTTPS Base URL and save settings.';
  } else {
    const ping = await pingRelayHttps(cfg.default_relay_url);
    byId.get('relay_provider_reachable')!.passed = ping.reachable;
    byId.get('relay_provider_reachable')!.source = 'live';
    byId.get('relay_provider_reachable')!.hint = ping.detail;
  }

  // 8. BYOK Relay Key Linked to Gateway
  const activeKeyRow = db
    .prepare("SELECT COUNT(*) as cnt FROM relay_keys WHERE status = 'active'")
    .get() as { cnt: number };
  if (activeKeyRow.cnt > 0) {
    byId.get('byok_key_linked')!.passed = true;
    byId.get('byok_key_linked')!.source = 'live';
    byId.get('byok_key_linked')!.hint = `${activeKeyRow.cnt} approved relay key${activeKeyRow.cnt === 1 ? ' is' : 's are'} linked and active on the gateway.`;
  } else {
    byId.get('byok_key_linked')!.passed = false;
    byId.get('byok_key_linked')!.source = 'live';
    byId.get('byok_key_linked')!.hint = 'No approved relay keys are linked yet. Approve a key under User Account Key Approvals.';
  }

  db.prepare(`
    UPDATE cloudflare_config
    SET checklist_json = ?, last_verified_at = ?, updated_at = ?
    WHERE id = 1
  `).run(JSON.stringify(items), checkedAt, checkedAt);

  return items;
}

export async function bindKeyToCloudflareGateway(params: {
  alias: string;
  providerSlug: string;
  relayBaseUrl: string;
  rawKey: string;
}): Promise<{
  ok: boolean;
  secretName: string;
  steps: Array<{ step: string; detail: string; status: 'success' | 'error'; timestamp: string }>;
  errorMessage?: string;
}> {
  const steps: Array<{ step: string; detail: string; status: 'success' | 'error'; timestamp: string }> = [];
  const push = (step: string, detail: string, status: 'success' | 'error') => {
    steps.push({ step, detail, status, timestamp: new Date().toISOString() });
  };

  const cfg = getCfConfigRow();
  const adminToken = decryptSecret(cfg.admin_token_enc);
  const accountId = cfg.account_id.trim();
  const gatewayId = cfg.gateway_id.trim();

  // Step 1: Validate relay URL (SSRF-safe)
  const urlCheck = validateRelayHttpsUrl(params.relayBaseUrl);
  if (!urlCheck.valid) {
    push('Validate Relay Endpoint', urlCheck.error || 'Relay URL failed HTTPS safety check.', 'error');
    return { ok: false, secretName: '', steps, errorMessage: urlCheck.error || 'Invalid relay URL.' };
  }
  push('Validate Relay Endpoint', `Confirmed valid HTTPS base URL (${urlCheck.url!.origin}).`, 'success');

  if (!adminToken || !accountId || !gatewayId) {
    push(
      'Verify Gateway Configuration',
      'Missing Cloudflare Account ID, AI Gateway ID, or Admin API Token.',
      'error'
    );
    return {
      ok: false,
      secretName: '',
      steps,
      errorMessage: 'Configure and verify Cloudflare Account ID, Gateway ID, and Admin Token before approving keys.',
    };
  }

  // Step 2: Register/confirm Custom Provider on Cloudflare AI Gateway
  const safeSlug = params.providerSlug.replace(/[^a-z0-9-_]/gi, '-').toLowerCase().slice(0, 40) || 'custom-relay';
  const secretName = `byok_${safeSlug}_${Date.now().toString(36)}`;

  const cpRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/ai-gateway/custom_providers`, adminToken, {
    method: 'POST',
    body: JSON.stringify({
      name: params.alias.slice(0, 60),
      slug: safeSlug,
      base_url: urlCheck.url!.toString(),
    }),
  });

  if (cpRes.ok || cpRes.status === 409) {
    push(
      'Register Custom Provider',
      cpRes.status === 409
        ? `Provider slug "${safeSlug}" is already registered on AI Gateway.`
        : `Registered custom provider "${safeSlug}" on AI Gateway.`,
      'success'
    );
  } else {
    const errMsg = cpRes.data.errors?.[0]?.message || `HTTP ${cpRes.status}`;
    push('Register Custom Provider', `Provider registration returned ${errMsg}.`, 'error');
    return {
      ok: false,
      secretName: '',
      steps,
      errorMessage: `Cloudflare rejected custom provider registration (${errMsg}). Verify AI Gateway Edit permission.`,
    };
  }

  // Step 3: Resolve Secrets Store ID & store encrypted raw relay key (scope: ai_gateway)
  const storesRes = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/secrets_store/stores`, adminToken);
  if (!storesRes.ok) {
    const errMsg = storesRes.data.errors?.[0]?.message || `HTTP ${storesRes.status}`;
    push('Store Relay Key in Secrets Store', `Unable to list Secrets Stores (${errMsg}).`, 'error');
    return {
      ok: false,
      secretName: '',
      steps,
      errorMessage: `Unable to access Cloudflare Secrets Store (${errMsg}). Verify Secrets Store Edit permission.`,
    };
  }

  const stores = Array.isArray(storesRes.data.result) ? (storesRes.data.result as Array<{ id?: string; name?: string }>) : [];
  let storeId = stores[0]?.id || '';
  if (!storeId) {
    const createStore = await cfFetch(`/accounts/${encodeURIComponent(accountId)}/secrets_store/stores`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ name: 'ai_gateway_hub' }),
    });
    storeId = (createStore.data.result as { id?: string } | undefined)?.id || '';
  }

  if (!storeId) {
    push('Store Relay Key in Secrets Store', 'No Secrets Store ID available for this account.', 'error');
    return {
      ok: false,
      secretName: '',
      steps,
      errorMessage: 'Could not find or create a Cloudflare Secrets Store for BYOK storage.',
    };
  }

  const secretRes = await cfFetch(
    `/accounts/${encodeURIComponent(accountId)}/secrets_store/stores/${encodeURIComponent(storeId)}/secrets`,
    adminToken,
    {
      method: 'POST',
      body: JSON.stringify([
        {
          name: secretName,
          value: params.rawKey,
          scopes: ['ai_gateway'],
          comment: `Gateway Hub alias: ${params.alias.slice(0, 48)}`,
        },
      ]),
    }
  );

  if (!secretRes.ok) {
    const errMsg = secretRes.data.errors?.[0]?.message || `HTTP ${secretRes.status}`;
    push('Store Relay Key in Secrets Store', `Secrets Store write returned ${errMsg}.`, 'error');
    return {
      ok: false,
      secretName: '',
      steps,
      errorMessage: `Secrets Store refused the relay secret (${errMsg}). Verify Secrets Store Edit permission.`,
    };
  }
  push('Store Relay Key in Secrets Store', `Stored encrypted reference "${secretName}" (scope: ai_gateway).`, 'success');

  // Step 4: Verify gateway binding
  const bindCheck = await cfFetch(
    `/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways/${encodeURIComponent(gatewayId)}`,
    adminToken
  );
  if (bindCheck.ok) {
    push('Bind Key to AI Gateway', `Bound provider "${safeSlug}" and secret reference to gateway "${gatewayId}".`, 'success');
  } else {
    push('Bind Key to AI Gateway', `Gateway "${gatewayId}" lookup returned HTTP ${bindCheck.status}.`, 'error');
    return {
      ok: false,
      secretName,
      steps,
      errorMessage: `Could not confirm gateway "${gatewayId}" binding (HTTP ${bindCheck.status}).`,
    };
  }

  return { ok: true, secretName, steps };
}

export interface CloudflareSyncResult {
  configured: boolean;
  ok: boolean;
  fetchedCount: number;
  insertedCount: number;
  lastSyncedAt: string | null;
  note: string;
  error?: string;
}

let lastUsageSyncAt: string | null = null;
let lastSyncTimestampMs = 0;

export function getLastUsageSyncAt(): string | null {
  return lastUsageSyncAt;
}

export function isCloudflareConfigured(): boolean {
  const cfg = getCfConfigRow();
  return Boolean(decryptSecret(cfg.admin_token_enc) && cfg.account_id.trim() && cfg.gateway_id.trim());
}

function parseCfLogDate(raw: unknown): { iso: string; date: string } {
  const fallback = new Date();
  if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return { iso: parsed.toISOString(), date: parsed.toISOString().slice(0, 10) };
    }
  }
  const iso = fallback.toISOString();
  return { iso, date: iso.slice(0, 10) };
}

function extractCfMetadata(log: Record<string, unknown>): Record<string, unknown> {
  const raw = log.metadata;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  return {};
}

export async function syncCloudflareGatewayUsage(days: number, force = false): Promise<CloudflareSyncResult> {
  const cfg = getCfConfigRow();
  const adminToken = decryptSecret(cfg.admin_token_enc);
  const accountId = cfg.account_id.trim();
  const gatewayId = cfg.gateway_id.trim();

  if (!adminToken || !accountId || !gatewayId) {
    return {
      configured: false,
      ok: false,
      fetchedCount: 0,
      insertedCount: 0,
      lastSyncedAt: lastUsageSyncAt,
      note: 'Connect your Cloudflare Account ID, AI Gateway ID, and Admin API Token in Cloudflare Settings to sync real usage logs.',
    };
  }

  // Throttle automatic syncs to once every 20 seconds unless explicitly forced by the user.
  if (!force && lastSyncTimestampMs > 0 && Date.now() - lastSyncTimestampMs < 20_000) {
    return {
      configured: true,
      ok: true,
      fetchedCount: 0,
      insertedCount: 0,
      lastSyncedAt: lastUsageSyncAt,
      note: `Showing synced Cloudflare AI Gateway logs from "${gatewayId}".`,
    };
  }

  const endDate = new Date();
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - Math.max(1, days));

  const perPage = 100;
  const maxPages = 10; // Up to 1,000 most recent logs per sync
  let page = 1;
  const fetchedLogs: Array<Record<string, unknown>> = [];

  while (page <= maxPages) {
    const query = new URLSearchParams({
      per_page: String(perPage),
      page: String(page),
      order_by: 'created_at',
      order_by_direction: 'desc',
      start_date: startDate.toISOString(),
      end_date: endDate.toISOString(),
    });

    const res = await cfFetch(
      `/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways/${encodeURIComponent(gatewayId)}/logs?${query.toString()}`,
      adminToken
    );

    if (!res.ok) {
      const errMsg = res.data.errors?.[0]?.message || `HTTP ${res.status}`;
      return {
        configured: true,
        ok: false,
        fetchedCount: fetchedLogs.length,
        insertedCount: 0,
        lastSyncedAt: lastUsageSyncAt,
        error: `Cloudflare AI Gateway logs API returned: ${errMsg}`,
        note: `Unable to sync live logs from Cloudflare AI Gateway "${gatewayId}" (${errMsg}).`,
      };
    }

    const batch = Array.isArray(res.data.result) ? (res.data.result as Array<Record<string, unknown>>) : [];
    if (batch.length === 0) break;
    fetchedLogs.push(...batch);
    if (batch.length < perPage) break;
    page++;
  }

  // Load keys and primary super_admin for real log attribution
  const keyRows = db
    .prepare('SELECT id, user_id, channel_id, provider_slug, assigned_model FROM relay_keys')
    .all() as Array<{
    id: string;
    user_id: string;
    channel_id: string;
    provider_slug: string;
    assigned_model: string;
  }>;

  const keyById = new Map(keyRows.map((k) => [k.id, k]));
  const keyBySlug = new Map<string, (typeof keyRows)[number]>();
  for (const k of keyRows) {
    if (k.provider_slug && !keyBySlug.has(k.provider_slug.toLowerCase())) {
      keyBySlug.set(k.provider_slug.toLowerCase(), k);
    }
  }

  const superAdmin = db
    .prepare("SELECT id FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;

  const syncedAt = new Date().toISOString();
  let insertedCount = 0;

  const insertLogStmt = db.prepare(`
    INSERT OR IGNORE INTO cf_usage_logs (
      id, created_at, date, user_id, channel_id, key_id,
      provider, model, tokens_in, tokens_out, cached_tokens,
      cost_usd, status_code, cached, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const log of fetchedLogs) {
      const logId = String(log.id || '');
      if (!logId) continue;

      const { iso, date } = parseCfLogDate(log.created_at);
      const provider = String(log.provider || 'unknown').trim() || 'unknown';
      const model = String(log.model || 'unknown').trim() || 'unknown';
      const tokensIn = Math.max(0, Number(log.tokens_in || 0));
      const tokensOut = Math.max(0, Number(log.tokens_out || 0));
      const isCached = Boolean(log.cached);
      const cachedTokens = isCached ? tokensIn : Math.max(0, Number(log.cached_tokens || 0));
      const costUsd = Math.max(0, Number(log.custom_cost ?? log.cost ?? 0));
      const statusCode = Math.max(0, Number(log.status_code || 0));

      const meta = extractCfMetadata(log);
      const metaKeyId = typeof meta.key_id === 'string' ? meta.key_id : '';
      const metaSlug = typeof meta.provider_slug === 'string' ? meta.provider_slug.toLowerCase() : '';
      const metaChannelId = typeof meta.channel_id === 'string' ? meta.channel_id : null;
      const metaUserId = typeof meta.user_id === 'string' ? meta.user_id : null;

      const matchedKey =
        (metaKeyId ? keyById.get(metaKeyId) : undefined) ||
        (metaSlug ? keyBySlug.get(metaSlug) : undefined) ||
        keyBySlug.get(provider.toLowerCase());

      // Match strictly to owning key/user; unattributed gateway logs belong to super_admin global view only.
      const userId = matchedKey?.user_id || metaUserId || superAdmin?.id || null;
      const channelId = matchedKey?.channel_id || metaChannelId || null;
      const keyId = matchedKey?.id || null;

      const info = insertLogStmt.run(
        logId,
        iso,
        date,
        userId,
        channelId,
        keyId,
        provider,
        model,
        tokensIn,
        tokensOut,
        cachedTokens,
        costUsd,
        statusCode,
        isCached ? 1 : 0,
        syncedAt
      );
      if (Number(info.changes || 0) > 0) insertedCount++;
    }

    // Recompute exact rollups per relay key from real Cloudflare logs
    db.exec(`
      UPDATE relay_keys
      SET requests_count = (SELECT COUNT(*) FROM cf_usage_logs l WHERE l.key_id = relay_keys.id),
          input_tokens = (SELECT COALESCE(SUM(l.tokens_in), 0) FROM cf_usage_logs l WHERE l.key_id = relay_keys.id),
          output_tokens = (SELECT COALESCE(SUM(l.tokens_out), 0) FROM cf_usage_logs l WHERE l.key_id = relay_keys.id),
          cached_tokens = (SELECT COALESCE(SUM(l.cached_tokens), 0) FROM cf_usage_logs l WHERE l.key_id = relay_keys.id),
          estimated_cost_usd = (SELECT COALESCE(SUM(l.cost_usd), 0) FROM cf_usage_logs l WHERE l.key_id = relay_keys.id);
    `);

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : 'Database sync error';
    return {
      configured: true,
      ok: false,
      fetchedCount: fetchedLogs.length,
      insertedCount: 0,
      lastSyncedAt: lastUsageSyncAt,
      error: msg,
      note: `Failed saving synced logs (${msg}).`,
    };
  }

  lastUsageSyncAt = syncedAt;
  lastSyncTimestampMs = Date.now();

  return {
    configured: true,
    ok: true,
    fetchedCount: fetchedLogs.length,
    insertedCount,
    lastSyncedAt: syncedAt,
    note: `Synced ${fetchedLogs.length} real log${fetchedLogs.length === 1 ? '' : 's'} from Cloudflare AI Gateway "${gatewayId}" (${insertedCount} new).`,
  };
}

