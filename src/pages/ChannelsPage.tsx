import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  KeyRound,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { ModelSelector } from '../components/ModelSelector';
import { apiFetch, formatCompact, formatUsd } from '../lib/api';
import type { AuthUser, ChannelItem, RelayKeyItem } from '../types';

interface ChannelsPageProps {
  token: string;
  user: AuthUser;
  globalModel: string;
  onGlobalModelChange: (model: string) => void;
}

const ENV_LABELS: Record<ChannelItem['environment'], string> = {
  production: 'Production',
  staging: 'Staging',
  development: 'Development',
  research: 'Research',
  client: 'Client',
};

export function ChannelsPage({ token, user, globalModel, onGlobalModelChange }: ChannelsPageProps) {
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [keys, setKeys] = useState<RelayKeyItem[]>([]);
  const [totalKeys, setTotalKeys] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'pending' | 'rejected'>('all');
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [loadingKeys, setLoadingKeys] = useState(false);

  const [banner, setBanner] = useState<{ type: 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create Channel modal
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [chName, setChName] = useState('');
  const [chDesc, setChDesc] = useState('');
  const [chEnv, setChEnv] = useState<ChannelItem['environment']>('production');
  const [chModel, setChModel] = useState(globalModel);

  // Add single key modal
  const [showAddKey, setShowAddKey] = useState(false);
  const [keyAlias, setKeyAlias] = useState('');
  const [keyValue, setKeyValue] = useState('');
  const [keyRelayUrl, setKeyRelayUrl] = useState('https://api.example-relay.com/v1');
  const [keySlug, setKeySlug] = useState('');
  const [keyModel, setKeyModel] = useState(globalModel);

  // Bulk import modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkRelayUrl, setBulkRelayUrl] = useState('https://api.example-relay.com/v1');
  const [bulkModel, setBulkModel] = useState(globalModel);
  const [bulkText, setBulkText] = useState('');
  const [importing, setImporting] = useState(false);

  const [pingingId, setPingingId] = useState<string | null>(null);

  const selectedChannel = channels.find((c) => c.id === selectedChannelId) || null;

  const loadChannels = async (preserveId?: string) => {
    setLoadingChannels(true);
    try {
      const data = await apiFetch<{ channels: ChannelItem[] }>('/api/channels', {}, token);
      setChannels(data.channels);
      const target = preserveId || selectedChannelId;
      if (target && data.channels.some((c) => c.id === target)) {
        setSelectedChannelId(target);
      } else if (data.channels.length > 0) {
        setSelectedChannelId(data.channels[0].id);
      } else {
        setSelectedChannelId('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load channels.');
    } finally {
      setLoadingChannels(false);
    }
  };

  const loadKeys = async (channelId: string, pageNum = page) => {
    if (!channelId) {
      setKeys([]);
      setTotalKeys(0);
      return;
    }
    setLoadingKeys(true);
    try {
      const params = new URLSearchParams({
        page: String(pageNum),
        pageSize: String(pageSize),
      });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const data = await apiFetch<{
        keys: RelayKeyItem[];
        total: number;
        page: number;
      }>(`/api/channels/${channelId}/keys?${params.toString()}`, {}, token);
      setKeys(data.keys);
      setTotalKeys(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load channel keys.');
    } finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    void loadChannels();
  }, [token]);

  useEffect(() => {
    setPage(1);
    void loadKeys(selectedChannelId, 1);
  }, [selectedChannelId, statusFilter, search]);

  useEffect(() => {
    if (selectedChannelId) {
      void loadKeys(selectedChannelId, page);
    }
  }, [page]);

  const handleChannelModelUpdate = async (newModel: string) => {
    onGlobalModelChange(newModel);
    if (!selectedChannel) return;
    try {
      await apiFetch(
        `/api/channels/${selectedChannel.id}`,
        { method: 'PATCH', body: JSON.stringify({ defaultModel: newModel }) },
        token
      );
      setChannels((prev) =>
        prev.map((c) => (c.id === selectedChannel.id ? { ...c, defaultModel: newModel } : c))
      );
    } catch {
      // ignore transient error
    }
  };

  const handleCreateChannel = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ channel: ChannelItem }>(
        '/api/channels',
        {
          method: 'POST',
          body: JSON.stringify({
            name: chName,
            description: chDesc,
            environment: chEnv,
            defaultModel: chModel,
          }),
        },
        token
      );
      setShowCreateChannel(false);
      setChName('');
      setChDesc('');
      await loadChannels(res.channel.id);
      setBanner({ type: 'success', text: `Channel "${res.channel.name}" created.` });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create channel.');
    }
  };

  const handleAddKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChannel) return;
    setError(null);
    try {
      const res = await apiFetch<{ message: string; key: RelayKeyItem }>(
        `/api/channels/${selectedChannel.id}/keys`,
        {
          method: 'POST',
          body: JSON.stringify({
            alias: keyAlias,
            apiKey: keyValue,
            relayBaseUrl: keyRelayUrl,
            providerSlug: keySlug,
            assignedModel: keyModel,
          }),
        },
        token
      );
      setShowAddKey(false);
      setKeyAlias('');
      setKeyValue('');
      setKeySlug('');
      setBanner({ type: 'warning', text: res.message });
      await Promise.all([loadChannels(selectedChannel.id), loadKeys(selectedChannel.id, 1)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add relay key.');
    }
  };

  const parseBulkEntries = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    return lines
      .map((line, idx) => {
        // Support CSV header skipping
        if (idx === 0 && /^alias\s*,\s*(api[_-]?key|key)/i.test(line)) return null;
        const parts = line.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
        if (parts.length === 1) {
          return {
            alias: `Imported Key ${idx + 1}`,
            apiKey: parts[0],
          };
        }
        return {
          alias: parts[0] || `Imported Key ${idx + 1}`,
          apiKey: parts[1] || '',
          relayBaseUrl: parts[2] || '',
          assignedModel: parts[3] || '',
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item && item.apiKey.length >= 6));
  };

  const parsedBulkPreview = parseBulkEntries(bulkText);

  const handleCsvFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = reader.result;
      if (typeof content === 'string') {
        setBulkText((prev) => (prev ? `${prev}\n${content}` : content));
      }
    };
    reader.readAsText(file);
  };

  const handleBulkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChannel || parsedBulkPreview.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      const res = await apiFetch<{ imported: number; skipped: number; message: string; errors: string[] }>(
        `/api/channels/${selectedChannel.id}/keys/bulk`,
        {
          method: 'POST',
          body: JSON.stringify({
            defaultRelayUrl: bulkRelayUrl,
            defaultModel: bulkModel,
            entries: parsedBulkPreview,
          }),
        },
        token
      );
      setShowBulkModal(false);
      setBulkText('');
      setBanner({
        type: 'warning',
        text: res.skipped > 0 ? `${res.message} (${res.skipped} skipped.)` : res.message,
      });
      await Promise.all([loadChannels(selectedChannel.id), loadKeys(selectedChannel.id, 1)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handlePingKey = async (keyId: string) => {
    setPingingId(keyId);
    try {
      const res = await apiFetch<{ statusText: string; detail: string; reachable: boolean }>(
        `/api/keys/${keyId}/test`,
        { method: 'POST' },
        token
      );
      setBanner({ type: res.reachable ? 'success' : 'warning', text: res.detail });
      await loadKeys(selectedChannelId, page);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ping failed.');
    } finally {
      setPingingId(null);
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    try {
      await apiFetch(`/api/keys/${keyId}`, { method: 'DELETE' }, token);
      await Promise.all([loadChannels(selectedChannelId), loadKeys(selectedChannelId, page)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete key.');
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalKeys / pageSize));

  return (
    <div className="space-y-5">
      {/* Top header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Channels & Bulk Key Management
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Organize unlimited project channels, assign Gemini models, and import API keys individually or in bulk.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-56">
            <ModelSelector
              value={selectedChannel?.defaultModel || globalModel}
              onChange={(m) => void handleChannelModelUpdate(m)}
              compact
            />
          </div>
          <button
            type="button"
            onClick={() => setShowCreateChannel(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            New Channel
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs font-medium ${
            banner.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : banner.type === 'warning'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Split Layout matching walkthrough blueprint */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left column: Channel selector cards */}
        <div className="space-y-2.5 lg:col-span-4 xl:col-span-3">
          {loadingChannels ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900/60" />
              ))}
            </div>
          ) : channels.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-center dark:border-slate-800 dark:bg-slate-900/60">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No channels yet</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create your first project channel to start adding keys.
              </p>
            </div>
          ) : (
            channels.map((ch) => {
              const active = ch.id === selectedChannelId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedChannelId(ch.id)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/5 dark:bg-cyan-500/10'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800/90 dark:bg-slate-900/60 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="truncate font-display text-sm font-semibold text-slate-900 dark:text-white">
                      {ch.name}
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {ENV_LABELS[ch.environment]}
                    </span>
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {ch.defaultModel}
                    {user.role === 'super_admin' && ch.ownerName ? ` · ${ch.ownerName}` : ''}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      {ch.activeKeys} Keys Active
                    </span>
                    {ch.pendingKeys > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {ch.pendingKeys} Pending
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right column: Channel keys dense grid */}
        <div className="min-w-0 lg:col-span-8 xl:col-span-9">
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-slate-900/60">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="truncate font-display text-base font-semibold text-slate-900 dark:text-white">
                    {selectedChannel ? selectedChannel.name : 'Channel Keys'}
                  </h2>
                  {selectedChannel && (
                    <span className="font-mono text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                      {selectedChannel.activeKeys} Keys Active · {selectedChannel.totalKeys} Total
                    </span>
                  )}
                </div>
                {selectedChannel?.description && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {selectedChannel.description}
                  </p>
                )}
              </div>

              {selectedChannel && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setKeyModel(selectedChannel.defaultModel);
                      setShowAddKey(true);
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Key
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkModel(selectedChannel.defaultModel);
                      setShowBulkModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-500"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Bulk Import Keys
                  </button>
                </div>
              )}
            </div>

            {/* Search & filter bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800/70">
              <div className="relative w-full max-w-xs">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search alias, masked key, model..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700/80 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950/70">
                {(['all', 'active', 'pending', 'rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Keys Table */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-5 py-3 font-medium">Key Alias</th>
                    <th className="px-4 py-3 font-medium">Masked Key</th>
                    <th className="px-4 py-3 font-medium">Model</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Usage</th>
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                  {loadingKeys ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                        Loading keys...
                      </td>
                    </tr>
                  ) : keys.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-12 text-center">
                        <KeyRound className="mx-auto mb-2 h-6 w-6 text-slate-400" />
                        <div className="text-sm font-medium text-slate-700 dark:text-slate-200">
                          No API keys in this view
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          Add a single relay key or use Bulk Import Keys to upload dozens at once.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    keys.map((k) => (
                      <tr key={k.id} className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{k.alias}</div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {k.relayBaseUrl}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                          {k.maskedKey}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                          {k.assignedModel}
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
                          {k.lastTestStatus && (
                            <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                              {k.lastTestStatus}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          <div>{formatCompact(k.requestsCount)} req</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatUsd(k.estimatedCostUsd)}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handlePingKey(k.id)}
                              disabled={pingingId === k.id}
                              title="Test HTTPS reachability"
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-cyan-500 hover:text-cyan-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:text-cyan-400"
                            >
                              <Activity className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteKey(k.id)}
                              title="Delete key"
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:border-rose-500 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400 dark:hover:text-rose-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalKeys > pageSize && (
              <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span className="tabular-nums">
                  Page {page} of {totalPages} · {totalKeys} keys
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create Channel Modal */}
      {showCreateChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setShowCreateChannel(false)} />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1628]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Create Channel
              </h3>
              <button type="button" onClick={() => setShowCreateChannel(false)} className="text-slate-400 hover:text-slate-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateChannel} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Channel Name</label>
                <input
                  type="text"
                  required
                  value={chName}
                  onChange={(e) => setChName(e.target.value)}
                  placeholder="e.g. Client-Project-X"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Description</label>
                <input
                  type="text"
                  value={chDesc}
                  onChange={(e) => setChDesc(e.target.value)}
                  placeholder="Optional routing notes"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Environment</label>
                  <select
                    value={chEnv}
                    onChange={(e) => setChEnv(e.target.value as ChannelItem['environment'])}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="production">Production</option>
                    <option value="staging">Staging</option>
                    <option value="development">Development</option>
                    <option value="client">Client</option>
                    <option value="research">Research</option>
                  </select>
                </div>
                <ModelSelector label="Default Model" value={chModel} onChange={setChModel} compact />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateChannel(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500"
                >
                  Create Channel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Single Key Modal */}
      {showAddKey && selectedChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setShowAddKey(false)} />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1628]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Submit Relay API Key
              </h3>
              <button type="button" onClick={() => setShowAddKey(false)} className="text-slate-400 hover:text-slate-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
              Keys submitted to <strong>{selectedChannel.name}</strong> enter Pending Admin Approval and are encrypted in our Secure Key Vault.
            </p>
            <form onSubmit={handleAddKey} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Key Alias / Label</label>
                <input
                  type="text"
                  required
                  value={keyAlias}
                  onChange={(e) => setKeyAlias(e.target.value)}
                  placeholder="Primary Relay Key"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Relay API Key</label>
                <input
                  type="password"
                  required
                  value={keyValue}
                  onChange={(e) => setKeyValue(e.target.value)}
                  placeholder="sk-relay-..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">HTTPS Relay Base URL</label>
                <input
                  type="url"
                  required
                  value={keyRelayUrl}
                  onChange={(e) => setKeyRelayUrl(e.target.value)}
                  placeholder="https://api.your-relay.com/v1"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Provider Slug</label>
                  <input
                    type="text"
                    value={keySlug}
                    onChange={(e) => setKeySlug(e.target.value)}
                    placeholder="auto-generated"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <ModelSelector label="Assigned Model" value={keyModel} onChange={setKeyModel} compact />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddKey(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500"
                >
                  Submit for Approval
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showBulkModal && selectedChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setShowBulkModal(false)} />
          <div className="relative z-10 w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1628]">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Bulk Import Keys · {selectedChannel.name}
              </h3>
              <button type="button" onClick={() => setShowBulkModal(false)} className="text-slate-400 hover:text-slate-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
              Paste one key per line or CSV rows (<code className="font-mono">alias,api_key,https_base_url,model</code>). Supports up to 500 keys per batch.
            </p>
            <form onSubmit={handleBulkSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Default HTTPS Relay Base URL
                  </label>
                  <input
                    type="url"
                    required
                    value={bulkRelayUrl}
                    onChange={(e) => setBulkRelayUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <ModelSelector label="Default Model" value={bulkModel} onChange={setBulkModel} compact />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Keys ({parsedBulkPreview.length} valid rows detected)
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400">
                    <Upload className="h-3.5 w-3.5" />
                    Upload CSV
                    <input type="file" accept=".csv,.txt" onChange={handleCsvFile} className="hidden" />
                  </label>
                </div>
                <textarea
                  rows={7}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`edge-west-01,sk-relay-example-key-1001\nedge-east-02,sk-relay-example-key-1002,https://api.relay.example/v1,gemini-4-hydrogen`}
                  className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing || parsedBulkPreview.length === 0}
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  {importing ? 'Importing...' : `Import ${parsedBulkPreview.length} Key${parsedBulkPreview.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
