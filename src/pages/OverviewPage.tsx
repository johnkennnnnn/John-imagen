import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  CheckCircle2,
  KeyRound,
  Layers,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { VideoWalkthroughCard } from '../components/VideoWalkthroughCard';
import { apiFetch, formatCompact, formatUsd } from '../lib/api';
import type { AuthUser, OverviewStats } from '../types';

interface OverviewPageProps {
  token: string;
  user: AuthUser;
  onNavigate: (tab: string) => void;
}

export function OverviewPage({ token, user, onNavigate }: OverviewPageProps) {
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isSuperAdmin = user.role === 'super_admin';

  const loadStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<OverviewStats>('/api/overview', {}, token);
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStats();
  }, [token]);

  return (
    <div className="space-y-6">
      {/* Header banner */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Welcome back, {user.fullName.split(' ')[0]}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isSuperAdmin
              ? 'Global overview of Cloudflare AI Gateway permissions, approved users, relay keys, and live consumption.'
              : 'Monitor your AI Gateway status, active channels, submitted keys, and live Platform Usage summary.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('channels')}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500"
          >
            <Layers className="h-3.5 w-3.5" />
            Manage Channels
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Gateway Status</span>
            <Activity className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-display text-xl font-semibold text-slate-900 dark:text-white">
            {loading ? '—' : stats?.gatewayStatus || 'Active'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {isSuperAdmin
              ? `Role: Super Admin`
              : 'Engine ready for routing'}
          </div>
        </div>

        {isSuperAdmin ? (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Verified Permissions</span>
              <ShieldCheck className="h-4 w-4 text-cyan-500" />
            </div>
            <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {loading ? '—' : `${stats?.verifiedTicks ?? 0}/${stats?.totalTicks ?? 8} Ticks`}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cloudflare')}
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400"
            >
              Run permission checker
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Channels</span>
              <Layers className="h-4 w-4 text-cyan-500" />
            </div>
            <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {loading ? '—' : stats?.activeChannels ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Organized project environments
            </div>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Keys</span>
            <KeyRound className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : stats?.activeKeys ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {loading
              ? 'Loading...'
              : `${stats?.pendingKeys ?? 0} pending admin approval`}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isSuperAdmin ? 'Global Consumption' : 'Personal Usage'}
            </span>
            <BarChart3 className="h-4 w-4 text-violet-500" />
          </div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatUsd(stats?.estimatedCostUsd ?? 0)}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {loading ? '—' : `${formatCompact(stats?.totalRequests ?? 0)} req · ${formatCompact(stats?.totalTokens ?? 0)} tok`}
          </div>
        </div>
      </div>

      {/* Quick Actions Strip */}
      <div className={`grid gap-4 ${isSuperAdmin ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
        <button
          type="button"
          onClick={() => onNavigate('usage')}
          className="flex items-start justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-cyan-500/60 dark:border-slate-800/90 dark:bg-slate-900/60 dark:hover:border-cyan-500/50"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {isSuperAdmin ? 'Usage & Consumption' : 'Platform Usage & Consumption'}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Explore daily token trends, cost curves, and model breakdowns.
            </div>
          </div>
          <BarChart3 className="h-4 w-4 shrink-0 text-cyan-500" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('agent')}
          className="flex items-start justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-cyan-500/60 dark:border-slate-800/90 dark:bg-slate-900/60 dark:hover:border-cyan-500/50"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              Open AI Agent
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Validate HTTPS endpoints, pick Gemini 4 models, or inspect status.
            </div>
          </div>
          <Bot className="h-4 w-4 shrink-0 text-cyan-500" />
        </button>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => onNavigate('users')}
            className="flex items-start justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-amber-500/60 dark:border-slate-800/90 dark:bg-slate-900/60 dark:hover:border-amber-500/50"
          >
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Manage Approved Users ({stats?.totalUsers ?? 1})
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create accounts and share white-labeled login links immediately.
              </div>
            </div>
            <Users className="h-4 w-4 shrink-0 text-amber-500" />
          </button>
        )}
      </div>

      {/* Embedded System Walkthrough Video */}
      <VideoWalkthroughCard
        videoUrl={stats?.videoUrl || ''}
        videoTitle={stats?.videoTitle || 'AI Gateway Hub — System Walkthrough'}
        isSuperAdmin={isSuperAdmin}
        onConfigure={isSuperAdmin ? () => onNavigate('cloudflare') : undefined}
      />

      {isSuperAdmin && (stats?.pendingKeys ?? 0) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-3.5 text-sm text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              <strong>{stats?.pendingKeys}</strong> submitted relay key{stats?.pendingKeys === 1 ? '' : 's'} waiting for your review and gateway binding.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('cloudflare')}
            className="whitespace-nowrap rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-500"
          >
            Review Approvals
          </button>
        </div>
      )}
    </div>
  );
}
