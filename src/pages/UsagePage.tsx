import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Coins, Cpu, Activity, RefreshCw } from 'lucide-react';
import { apiFetch, formatCompact, formatUsd } from '../lib/api';
import type { AuthUser, UsageResponse } from '../types';

interface UsagePageProps {
  token: string;
  user: AuthUser;
}

export function UsagePage({ token, user }: UsagePageProps) {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [days, setDays] = useState(14);
  const [selectedUserId, setSelectedUserId] = useState('all');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isSuperAdmin = user.role === 'super_admin';

  const loadUsage = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ days: String(days) });
      if (isSuperAdmin && selectedUserId !== 'all') {
        params.set('userId', selectedUserId);
      }
      const res = await apiFetch<UsageResponse>(`/api/usage?${params.toString()}`, {}, token);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load usage analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsage();
  }, [token, days, selectedUserId, isSuperAdmin]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setSyncNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; note: string; error?: string }>(
        '/api/usage/sync',
        { method: 'POST', body: JSON.stringify({ days }) },
        token
      );
      if (res.error) {
        setError(res.error);
      } else {
        setSyncNotice(res.note);
      }
      await loadUsage();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync live usage.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            {data?.sourceLabel || (isSuperAdmin ? 'Global Cloudflare AI Gateway Usage' : 'Platform Usage & Consumption')}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {data?.telemetryMode || 'Live daily token throughput, request volume, and consumption.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isSuperAdmin && data?.users && data.users.length > 0 && (
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="all">All Users (Global)</option>
              {data.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.email})
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  days === d
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Live Usage'}
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {syncNotice}
        </div>
      )}

      {(error || data?.syncError) && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {error || data?.syncError}
        </div>
      )}

      {/* Three top KPI cards */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Requests</span>
            <Activity className="h-4 w-4 text-cyan-500" />
          </div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatCompact(data?.summary.totalRequests ?? 0)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Across {data?.summary.activeChannels ?? 0} channels · {data?.summary.activeKeys ?? 0} active keys
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Tokens Used</span>
            <Cpu className="h-4 w-4 text-violet-500" />
          </div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatCompact(data?.summary.totalTokens ?? 0)}
          </div>
          <div className="mt-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            In: {formatCompact(data?.summary.inputTokens ?? 0)} · Out: {formatCompact(data?.summary.outputTokens ?? 0)} · Cached: {formatCompact(data?.summary.cachedTokens ?? 0)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Estimated Cost</span>
            <Coins className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatUsd(data?.summary.estimatedCostUsd ?? 0)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Last {days} days consumption total
          </div>
        </div>
      </div>

      {/* Smooth cyan-to-violet gradient Daily Token Consumption & Cost area chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Daily Token Consumption & Cost
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Hover any point to inspect exact daily tokens, requests, and estimated dollar cost.
            </p>
          </div>
          <BarChart3 className="h-4 w-4 text-slate-400" />
        </div>

        {loading ? (
          <div className="h-72 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/50" />
        ) : !data || data.daily.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 text-center dark:border-slate-800">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              No consumption recorded yet
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              {isSuperAdmin
                ? data?.cfConfigured
                  ? 'No real request logs were returned from your Cloudflare AI Gateway for this date range yet. Send traffic through your gateway and click Sync Live Usage.'
                  : 'Connect your Cloudflare Account ID, AI Gateway ID, and Admin API Token in Cloudflare Settings to track real usage logs.'
                : 'Usage metrics will appear here automatically once your approved API keys handle live gateway traffic.'}
            </p>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.daily} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="tokenAreaGradient" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#06B6D4" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#8B5CF6" stopOpacity={0.28} />
                  </linearGradient>
                  <linearGradient id="tokenStrokeGradient" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#22D3EE" />
                    <stop offset="100%" stopColor="#A78BFA" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => formatCompact(v)}
                  width={54}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as UsageResponse['daily'][number];
                    return (
                      <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">{label}</div>
                        <div className="mt-1.5 space-y-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <div>Tokens: {row.totalTokens.toLocaleString()}</div>
                          <div>Requests: {row.requests.toLocaleString()}</div>
                          <div className="text-emerald-600 dark:text-emerald-400">Cost: {formatUsd(row.costUsd)}</div>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="totalTokens"
                  stroke="url(#tokenStrokeGradient)"
                  strokeWidth={2.5}
                  fill="url(#tokenAreaGradient)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Side-by-side horizontal progress breakdowns */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Usage by Channel
          </h3>
          <div className="mt-4 space-y-3.5">
            {!data || data.byChannel.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No channel activity recorded yet.</p>
            ) : (
              data.byChannel.map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {row.label}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatCompact(row.totalTokens)} tok · {formatUsd(row.costUsd)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-teal-400"
                      style={{ width: `${Math.max(3, row.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Usage by Model
          </h3>
          <div className="mt-4 space-y-3.5">
            {!data || data.byModel.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No model activity recorded yet.</p>
            ) : (
              data.byModel.map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate font-mono font-medium text-slate-800 dark:text-slate-200">
                      {row.label}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {row.sharePct}% · {formatUsd(row.costUsd)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400"
                      style={{ width: `${Math.max(3, row.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Breakdown by Key Alias */}
      {data && data.byKey.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Breakdown by Key Alias
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Key Alias</th>
                  <th className="px-4 py-2.5 font-medium">Masked Key</th>
                  <th className="px-4 py-2.5 text-right font-medium">Requests</th>
                  <th className="px-4 py-2.5 text-right font-medium">Tokens</th>
                  <th className="px-5 py-2.5 text-right font-medium">Estimated Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                {data.byKey.map((k, idx) => (
                  <tr key={`${k.label}-${idx}`}>
                    <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{k.label}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">{k.sublabel}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {k.requests.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {k.totalTokens.toLocaleString()}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatUsd(k.costUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
