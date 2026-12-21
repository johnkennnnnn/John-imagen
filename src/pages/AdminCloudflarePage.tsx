import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Film,
  Loader2,
  Save,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, formatShortDate } from '../lib/api';
import type {
  ApprovalStepLog,
  GatewayConfigView,
  ManagedUser,
  PermissionCheckItem,
  RelayKeyItem,
} from '../types';

interface AdminCloudflarePageProps {
  token: string;
  selectedModel: string;
  initialUserIdFilter?: string;
  onStartOrchestration: (payload: {
    keyAlias: string;
    maskedKey: string;
    steps: ApprovalStepLog[];
    finalStatus: 'running' | 'active' | 'error';
    summary?: string;
    error?: string;
  }) => void;
}

export function AdminCloudflarePage({
  token,
  selectedModel,
  initialUserIdFilter,
  onStartOrchestration,
}: AdminCloudflarePageProps) {
  const [config, setConfig] = useState<GatewayConfigView | null>(null);
  const [accountId, setAccountId] = useState('');
  const [gatewayId, setGatewayId] = useState('');
  const [adminToken, setAdminToken] = useState('');
  const [runtimeToken, setRuntimeToken] = useState('');
  const [defaultRelayUrl, setDefaultRelayUrl] = useState('');
  const [defaultProviderSlug, setDefaultProviderSlug] = useState('custom-relay');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState('');

  const [showAdminToken, setShowAdminToken] = useState(false);
  const [showRuntimeToken, setShowRuntimeToken] = useState(false);

  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checklist, setChecklist] = useState<PermissionCheckItem[]>([]);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // User Account Key Approvals
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>(initialUserIdFilter || 'all');
  const [keys, setKeys] = useState<RelayKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const loadConfig = async () => {
    try {
      const cfg = await apiFetch<GatewayConfigView>('/api/admin/cloudflare/config', {}, token);
      setConfig(cfg);
      setAccountId(cfg.accountId);
      setGatewayId(cfg.gatewayId);
      setDefaultRelayUrl(cfg.defaultRelayUrl);
      setDefaultProviderSlug(cfg.defaultProviderSlug);
      setChecklist(cfg.checklist);
      setVideoUrl(cfg.videoUrl);
      setVideoTitle(cfg.videoTitle);
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load settings.' });
    }
  };

  const loadUsers = async () => {
    try {
      const res = await apiFetch<{ users: ManagedUser[] }>('/api/admin/users', {}, token);
      setUsers(res.users);
    } catch {
      // ignore
    }
  };

  const loadKeysForUser = async (uid: string) => {
    setLoadingKeys(true);
    try {
      const endpoint = uid === 'all' ? '/api/admin/keys/all' : `/api/admin/users/${uid}/keys`;
      const res = await apiFetch<{ keys: RelayKeyItem[] }>(endpoint, {}, token);
      setKeys(res.keys);
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load keys.' });
    } finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    void loadConfig();
    void loadUsers();
  }, [token]);

  useEffect(() => {
    if (initialUserIdFilter) {
      setSelectedUserId(initialUserIdFilter);
    }
  }, [initialUserIdFilter]);

  useEffect(() => {
    void loadKeysForUser(selectedUserId);
  }, [token, selectedUserId]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiFetch<{
        adminTokenMasked: string;
        hasAdminToken: boolean;
        runtimeTokenMasked: string;
        hasRuntimeToken: boolean;
      }>(
        '/api/admin/cloudflare/config',
        {
          method: 'PUT',
          body: JSON.stringify({
            accountId,
            gatewayId,
            ...(adminToken.trim() ? { adminToken: adminToken.trim() } : {}),
            ...(runtimeToken.trim() ? { runtimeToken: runtimeToken.trim() } : {}),
            defaultRelayUrl,
            defaultProviderSlug,
            videoUrl,
            videoTitle,
          }),
        },
        token
      );
      setAdminToken('');
      setRuntimeToken('');
      setConfig((prev) => (prev ? { ...prev, ...res } : prev));
      setNotice({ type: 'success', text: 'Cloudflare configuration and walkthrough settings saved securely.' });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save configuration.' });
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPermissions = async () => {
    setChecking(true);
    setNotice(null);
    try {
      const res = await apiFetch<{
        checklist: PermissionCheckItem[];
        passedCount: number;
        totalCount: number;
      }>('/api/admin/cloudflare/verify', { method: 'POST' }, token);
      setChecklist(res.checklist);
      setNotice({
        type: res.passedCount === res.totalCount ? 'success' : 'error',
        text: `Verification complete: ${res.passedCount}/${res.totalCount} checks passed.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setChecking(false);
    }
  };

  const handleApproveKey = async (k: RelayKeyItem) => {
    setApprovingId(k.id);
    setNotice(null);

    const runningSteps: ApprovalStepLog[] = [
      {
        step: 'Initializing BYOK connection',
        detail: `Connecting "${k.alias}" (${k.maskedKey}) through Cloudflare AI Gateway...`,
        status: 'running',
        timestamp: new Date().toISOString(),
      },
      {
        step: 'Storing Relay Key in Secrets Store',
        detail: 'Waiting for permission verification gate...',
        status: 'pending',
        timestamp: new Date().toISOString(),
      },
      {
        step: 'Binding key to AI Gateway',
        detail: 'Pending provider registration...',
        status: 'pending',
        timestamp: new Date().toISOString(),
      },
    ];

    onStartOrchestration({
      keyAlias: k.alias,
      maskedKey: k.maskedKey,
      steps: runningSteps,
      finalStatus: 'running',
    });

    try {
      const res = await apiFetch<{
        ok: boolean;
        status: string;
        secretName: string;
        agentSummary: string;
        steps: ApprovalStepLog[];
      }>(
        `/api/admin/keys/${k.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ model: selectedModel }),
        },
        token
      );
      onStartOrchestration({
        keyAlias: k.alias,
        maskedKey: k.maskedKey,
        steps: res.steps,
        finalStatus: 'active',
        summary: res.agentSummary,
      });
      await Promise.all([loadKeysForUser(selectedUserId), loadConfig(), loadUsers()]);
    } catch (err: unknown) {
      const apiErr = err as { message?: string; payload?: { steps?: ApprovalStepLog[] } };
      onStartOrchestration({
        keyAlias: k.alias,
        maskedKey: k.maskedKey,
        steps: apiErr?.payload?.steps || [
          {
            step: 'Approval Blocked',
            detail: apiErr?.message || 'Unable to bind key to Cloudflare AI Gateway.',
            status: 'error',
            timestamp: new Date().toISOString(),
          },
        ],
        finalStatus: 'error',
        error: apiErr?.message || 'Approval failed.',
      });
    } finally {
      setApprovingId(null);
    }
  };

  const handleRejectKey = async (k: RelayKeyItem) => {
    try {
      await apiFetch(
        `/api/admin/keys/${k.id}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Endpoint or credentials did not pass admin review.' }),
        },
        token
      );
      setNotice({ type: 'success', text: `Rejected "${k.alias}". The user received a white-labeled notification.` });
      await Promise.all([loadKeysForUser(selectedUserId), loadUsers()]);
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Reject action failed.' });
    }
  };

  const passedCount = checklist.filter((i) => i.passed === true).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Cloudflare Settings & Permissions
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Super Admin only. Standard users never see Cloudflare branding, tokens, or checklist status.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleVerifyPermissions()}
          disabled={checking}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 disabled:opacity-60"
        >
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
          {checking ? 'Checking Permissions...' : 'Check Permissions & Verify Setup'}
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            notice.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Credential Grid + Walkthrough Video Settings */}
      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800/90 dark:bg-slate-900/60">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Cloudflare Credentials
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Raw tokens are encrypted server-side and masked after saving—leave token inputs blank to keep the existing saved token.
        </p>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Cloudflare Account ID
            </label>
            <input
              type="text"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              placeholder="32-character account ID"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              AI Gateway ID (slug)
            </label>
            <input
              type="text"
              value={gatewayId}
              onChange={(e) => setGatewayId(e.target.value)}
              placeholder="my-ai-gateway"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Admin / Setup API Token
              </label>
              {config?.hasAdminToken && (
                <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  Saved: {config.adminTokenMasked}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showAdminToken ? 'text' : 'password'}
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder={config?.hasAdminToken ? 'Leave blank to keep saved token' : 'Enter Cloudflare Admin API Token'}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3.5 pr-10 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowAdminToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label="Toggle admin token visibility"
              >
                {showAdminToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Runtime API Token (optional)
              </label>
              {config?.hasRuntimeToken && (
                <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  Saved: {config.runtimeTokenMasked}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showRuntimeToken ? 'text' : 'password'}
                value={runtimeToken}
                onChange={(e) => setRuntimeToken(e.target.value)}
                placeholder={config?.hasRuntimeToken ? 'Leave blank to keep saved token' : 'Optional scoped inference token'}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3.5 pr-10 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowRuntimeToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label="Toggle runtime token visibility"
              >
                {showRuntimeToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Default Custom Relay HTTPS Base URL
            </label>
            <input
              type="url"
              value={defaultRelayUrl}
              onChange={(e) => setDefaultRelayUrl(e.target.value)}
              placeholder="https://api.your-relay.com/v1"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Default Provider Slug
            </label>
            <input
              type="text"
              value={defaultProviderSlug}
              onChange={(e) => setDefaultProviderSlug(e.target.value)}
              placeholder="custom-relay"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Embedded System Walkthrough Video Setting */}
        <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Film className="h-4 w-4 text-cyan-500" />
            <span>Embedded System Walkthrough Video</span>
          </div>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Video Title
              </label>
              <input
                type="text"
                value={videoTitle}
                onChange={(e) => setVideoTitle(e.target.value)}
                placeholder="AI Gateway Hub — System Walkthrough"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Hosted Video URL (MP4, YouTube, Loom, or Vimeo)
              </label>
              <input
                type="text"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://cdn.example.com/walkthrough.mp4"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-cyan-600 dark:hover:bg-cyan-500"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Configuration'}
          </button>
        </div>
      </form>

      {/* Automated 8-point Permissions Checklist */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800/90 dark:bg-slate-900/60">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Automated Permissions Checklist
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {config?.lastVerifiedAt
                ? `Last checked ${formatShortDate(config.lastVerifiedAt)} · ${passedCount}/${checklist.length} verified`
                : 'Click "Check Permissions & Verify Setup" to run live Cloudflare API checks.'}
            </p>
          </div>
          <span className="font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {passedCount}/{checklist.length} Ticks
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {checklist.map((item) => (
            <div
              key={item.id}
              className={`flex items-start gap-3 rounded-lg border p-3.5 ${
                item.passed === true
                  ? 'border-emerald-500/30 bg-emerald-500/5'
                  : item.passed === false
                  ? 'border-rose-500/30 bg-rose-500/5'
                  : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/50'
              }`}
            >
              {checking ? (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-cyan-500" />
              ) : item.passed === true ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              ) : item.passed === false ? (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              ) : (
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {item.label}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {item.hint}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* User Account Key Approvals */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              User Account Key Approvals
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Select a user account to review submitted relay keys and run automated BYOK binding via the Gemini AI Agent drawer.
            </p>
          </div>
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="all">All User Accounts</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.pendingKeyCount} pending)
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-6 py-3 font-medium">User Account</th>
                <th className="px-4 py-3 font-medium">Key Alias / Channel</th>
                <th className="px-4 py-3 font-medium">Masked Key</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-6 py-3 text-right font-medium">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
              {loadingKeys ? (
                <tr>
                  <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                    Loading submitted relay keys...
                  </td>
                </tr>
              ) : keys.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                    No relay keys submitted for this account yet.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.id} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-6 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{k.ownerName}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{k.ownerEmail}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{k.alias}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {k.channelName} · {k.providerSlug}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                      {k.maskedKey}
                    </td>
                    <td className="px-4 py-3">
                      {k.status === 'active' ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Connected & Active
                        </span>
                      ) : k.status === 'pending' ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <Clock className="h-3 w-3" />
                          Pending Admin Approval
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                          <XCircle className="h-3 w-3" />
                          Rejected
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {k.status === 'pending' ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRejectKey(k)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-rose-500 hover:text-rose-500 dark:border-slate-700 dark:text-slate-300"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={approvingId === k.id}
                            onClick={() => void handleApproveKey(k)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-cyan-500 disabled:opacity-60"
                          >
                            {approvingId === k.id && <Loader2 className="h-3 w-3 animate-spin" />}
                            Approve Key Connection
                          </button>
                        </div>
                      ) : (
                        <span className="font-mono text-[11px] text-slate-400">
                          {k.cfSecretName ? k.cfSecretName : 'Reviewed'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
