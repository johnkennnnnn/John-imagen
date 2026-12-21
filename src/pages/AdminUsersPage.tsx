import { useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, formatShortDate, generateClientPassword } from '../lib/api';
import type { ManagedUser } from '../types';

interface AdminUsersPageProps {
  token: string;
  onInspectUserKeys: (userId: string) => void;
}

interface ShareableAccess {
  loginUrl: string;
  fullName: string;
  email: string;
  password: string;
  role: string;
}

export function AdminUsersPage({ token, onInspectUserKeys }: AdminUsersPageProps) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [creating, setCreating] = useState(false);

  // Shareable Access Card (white-labeled!)
  const [shareCard, setShareCard] = useState<ShareableAccess | null>(null);
  const [showSharePassword, setShowSharePassword] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ users: ManagedUser[] }>('/api/admin/users', {}, token);
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, [token]);

  const handleCopy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard refusal in restricted contexts
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: ManagedUser; shareableAccess: ShareableAccess }>(
        '/api/admin/users',
        {
          method: 'POST',
          body: JSON.stringify({ fullName, email, password, role }),
        },
        token
      );
      setShowCreate(false);
      setFullName('');
      setEmail('');
      setPassword('');
      setRole('user');
      setShowSharePassword(false);
      setShareCard(res.shareableAccess);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (u: ManagedUser) => {
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    try {
      await apiFetch(
        `/api/admin/users/${u.id}`,
        { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) },
        token
      );
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update user status.');
    }
  };

  const handleDeleteUser = async (u: ManagedUser) => {
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' }, token);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete user.');
    }
  };

  const combinedCopyText = shareCard
    ? `AI Gateway Hub — Approved Login Details\n\nLogin Link: ${shareCard.loginUrl}\nEmail: ${shareCard.email}\nPassword: ${shareCard.password}\nRole: ${shareCard.role}`
    : '';

  return (
    <div className="space-y-6">
      {/* Header matching walkthrough blueprint (amber/orange primary CTA) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Users & Access Management
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Public signup is locked. Create approved accounts below and share their white-labeled login link.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setPassword(generateClientPassword(16));
            setShowCreate(true);
          }}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-500"
        >
          <Plus className="h-4 w-4" />
          Create Approved User
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Shareable Access Card (completely white-labeled) */}
      {shareCard && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-5 dark:bg-emerald-950/20">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                User Created — Shareable Login Link
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Share these login details with <strong>{shareCard.fullName}</strong>. You remain signed in as Super Admin.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('all', combinedCopyText)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
              >
                {copiedField === 'all' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedField === 'all' ? 'Copied All' : 'Copy Login Details'}
              </button>
              <button
                type="button"
                onClick={() => setShareCard(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                aria-label="Dismiss access card"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Website Login Link</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-slate-900 dark:text-slate-100">
                  {shareCard.loginUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('url', shareCard.loginUrl)}
                  className="shrink-0 text-slate-400 hover:text-cyan-500"
                  title="Copy login URL"
                >
                  {copiedField === 'url' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Email</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-slate-900 dark:text-slate-100">
                  {shareCard.email}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('email', shareCard.email)}
                  className="shrink-0 text-slate-400 hover:text-cyan-500"
                  title="Copy email"
                >
                  {copiedField === 'email' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Password</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-slate-900 dark:text-slate-100">
                  {showSharePassword ? shareCard.password : '••••••••••••••'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSharePassword((v) => !v)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    title={showSharePassword ? 'Mask password' : 'Reveal password'}
                  >
                    {showSharePassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy('pw', shareCard.password)}
                    className="text-slate-400 hover:text-cyan-500"
                    title="Copy password"
                  >
                    {copiedField === 'pw' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* User Directory Table */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-slate-900/60">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Pending Keys</th>
                <th className="px-4 py-3 font-medium">Date Created</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                    Loading user directory...
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{u.fullName}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-700 dark:text-slate-300">
                      {u.role.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium capitalize ${
                          u.status === 'active'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {u.pendingKeyCount > 0 ? (
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          {u.pendingKeyCount} pending
                        </span>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">
                          0 · {u.activeKeyCount} active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-400">
                      {formatShortDate(u.createdAt)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectUserKeys(u.id)}
                          title="Inspect submitted keys"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-cyan-500 hover:text-cyan-600 dark:border-slate-700 dark:text-slate-200 dark:hover:text-cyan-400"
                        >
                          <KeyRound className="h-3 w-3" />
                          Keys
                        </button>
                        {u.role !== 'super_admin' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleStatus(u)}
                              title={u.status === 'active' ? 'Suspend user' : 'Reactivate user'}
                              className="rounded-md border border-slate-200 p-1.5 text-slate-600 transition-colors hover:border-amber-500 hover:text-amber-600 dark:border-slate-700 dark:text-slate-300"
                            >
                              {u.status === 'active' ? <Ban className="h-3 w-3" /> : <UserCheck className="h-3 w-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteUser(u)}
                              title="Delete user"
                              className="rounded-md border border-slate-200 p-1.5 text-slate-500 transition-colors hover:border-rose-500 hover:text-rose-500 dark:border-slate-700 dark:text-slate-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Approved User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setShowCreate(false)} />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1628]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Create Approved User
              </h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jordan Patel"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="jordan@company.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>
                  <button
                    type="button"
                    onClick={() => setPassword(generateClientPassword(16))}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-600 hover:underline dark:text-cyan-400"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Generate Strong Password
                  </button>
                </div>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'user' | 'admin')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="user">User (Standard White-Label Member)</option>
                  <option value="admin">Admin (White-Label Member)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
