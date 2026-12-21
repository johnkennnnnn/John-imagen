import { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Bot,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PlayCircle,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { AgentDrawer } from './components/AgentDrawer';
import { AuthGate } from './components/AuthGate';
import { apiFetch } from './lib/api';
import { AdminCloudflarePage } from './pages/AdminCloudflarePage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AgentPage } from './pages/AgentPage';
import { ChannelsPage } from './pages/ChannelsPage';
import { OverviewPage } from './pages/OverviewPage';
import { UsagePage } from './pages/UsagePage';
import type { ApprovalStepLog, AuthUser, NotificationItem } from './types';

type TabId = 'overview' | 'agent' | 'channels' | 'usage' | 'users' | 'cloudflare';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  // Session bearer token held strictly in memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [globalModel, setGlobalModel] = useState('gemini-helium');
  const [isDark, setIsDark] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Notifications
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  // AI Agent side drawer & live approval orchestration trace
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [orchestration, setOrchestration] = useState<{
    active: boolean;
    keyAlias: string;
    maskedKey: string;
    finalStatus: 'idle' | 'running' | 'active' | 'error';
    steps: ApprovalStepLog[];
    summary?: string;
    error?: string;
  }>({
    active: false,
    keyAlias: '',
    maskedKey: '',
    finalStatus: 'idle',
    steps: [],
  });

  const [approvalUserFilter, setApprovalUserFilter] = useState<string>('all');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    const checkBootstrap = async () => {
      try {
        const res = await apiFetch<{ needsSetup: boolean }>('/api/auth/bootstrap-status');
        setNeedsSetup(res.needsSetup);
      } catch {
        setNeedsSetup(false);
      } finally {
        setBooting(false);
      }
    };
    void checkBootstrap();
  }, []);

  const loadNotifications = async (authToken: string) => {
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications', {}, authToken);
      setNotifications(res.notifications);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (token) {
      void loadNotifications(token);
    }
  }, [token, activeTab]);

  const handleAuthenticated = (payload: { token: string; user: AuthUser }) => {
    setToken(payload.token);
    setUser(payload.user);
    setNeedsSetup(false);
    setActiveTab('overview');
  };

  const handleLogout = async () => {
    if (token) {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' }, token);
      } catch {
        // ignore
      }
    }
    setToken(null);
    setUser(null);
    setNotifications([]);
    setDrawerOpen(false);
    setActiveTab('overview');
  };

  const handleMarkAllRead = async () => {
    if (!token) return;
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' }, token);
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // ignore
    }
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-[#090F1D] dark:text-slate-400">
        Loading AI Gateway Hub...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthGate needsSetup={needsSetup} onAuthenticated={handleAuthenticated} />;
  }

  const isSuperAdmin = user.role === 'super_admin';
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navItems: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'agent', label: 'AI Agent', icon: Bot },
    { id: 'channels', label: 'Channels', icon: Layers },
    { id: 'usage', label: isSuperAdmin ? 'Usage & Consumption' : 'Platform Usage', icon: BarChart3 },
    ...(isSuperAdmin
      ? [
          { id: 'users' as const, label: 'Users', icon: Users },
          { id: 'cloudflare' as const, label: 'Cloudflare Settings', icon: Settings },
        ]
      : []),
  ];

  const activeNavLabel = navItems.find((i) => i.id === activeTab)?.label || 'Overview';

  const navigate = (tab: string) => {
    const valid: TabId[] = isSuperAdmin
      ? ['overview', 'agent', 'channels', 'usage', 'users', 'cloudflare']
      : ['overview', 'agent', 'channels', 'usage'];
    if (valid.includes(tab as TabId)) {
      setActiveTab(tab as TabId);
    }
    setMobileMenuOpen(false);
  };

  const handleWatchGuide = () => {
    setActiveTab('overview');
    setMobileMenuOpen(false);
    setTimeout(() => {
      document.getElementById('walkthrough-guide')?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-[#090F1D] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Persistent Left Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 dark:border-slate-800/90 dark:bg-[#0B1221] lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800/90">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <Layers className="h-4 w-4" />
            </div>
            <span className="whitespace-nowrap font-display text-base font-semibold tracking-tight text-slate-900 dark:text-white">
              AI Gateway Hub
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-500 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Watch Guide shortcut */}
        <div className="px-3.5 pt-4">
          <button
            type="button"
            onClick={handleWatchGuide}
            className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-cyan-500/60 hover:text-cyan-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-200 dark:hover:text-cyan-300"
          >
            <PlayCircle className="h-4 w-4 text-cyan-500" />
            <span>Watch Guide</span>
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="mt-4 flex-1 space-y-1 px-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-cyan-500/10 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-cyan-600 dark:text-cyan-400' : ''}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User Profile Footer */}
        <div className="border-t border-slate-200 p-4 dark:border-slate-800/90">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {user.fullName}
              </div>
              <div className="truncate text-[11px] capitalize text-slate-500 dark:text-slate-400">
                {user.role.replace('_', ' ')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090F1D]/85 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 truncate text-xs text-slate-500 dark:text-slate-400">
              <span>AI Gateway Hub</span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Theme toggle */}
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label="Toggle color theme"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition-colors hover:border-cyan-500/60 hover:text-slate-900 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Notifications popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifications((s) => !s)}
                aria-label="Notifications"
                className="relative rounded-lg border border-slate-200 p-2 text-slate-600 transition-colors hover:border-cyan-500/60 hover:text-slate-900 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-600 px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowNotifications(false)} />
                  <div className="absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">Notifications</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllRead()}
                          className="text-[11px] font-medium text-cyan-600 hover:underline dark:text-cyan-400"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 divide-y divide-slate-200/70 overflow-y-auto dark:divide-slate-800">
                      {notifications.length === 0 ? (
                        <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          No notifications yet.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <div key={n.id} className={`px-4 py-3 text-xs ${n.isRead ? 'opacity-70' : ''}`}>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</div>
                            <div className="mt-0.5 text-slate-600 dark:text-slate-400">{n.message}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* AI Agent Drawer Trigger */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500"
            >
              <Bot className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">AI Agent</span>
            </button>
          </div>
        </header>

        {/* Active Page Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {activeTab === 'overview' && (
            <OverviewPage token={token} user={user} onNavigate={navigate} />
          )}
          {activeTab === 'agent' && (
            <AgentPage
              token={token}
              user={user}
              selectedModel={globalModel}
              onModelChange={setGlobalModel}
            />
          )}
          {activeTab === 'channels' && (
            <ChannelsPage
              token={token}
              user={user}
              globalModel={globalModel}
              onGlobalModelChange={setGlobalModel}
            />
          )}
          {activeTab === 'usage' && <UsagePage token={token} user={user} />}
          {activeTab === 'users' && isSuperAdmin && (
            <AdminUsersPage
              token={token}
              onInspectUserKeys={(uid) => {
                setApprovalUserFilter(uid);
                setActiveTab('cloudflare');
              }}
            />
          )}
          {activeTab === 'cloudflare' && isSuperAdmin && (
            <AdminCloudflarePage
              token={token}
              selectedModel={globalModel}
              initialUserIdFilter={approvalUserFilter}
              onStartOrchestration={(payload) => {
                setOrchestration({ active: true, ...payload });
                setDrawerOpen(true);
              }}
            />
          )}
        </main>
      </div>

      {/* Right-Side AI Agent Slide-Over Drawer */}
      <AgentDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        token={token}
        user={user}
        selectedModel={globalModel}
        onModelChange={setGlobalModel}
        orchestration={orchestration}
        onClearOrchestration={() =>
          setOrchestration({ active: false, keyAlias: '', maskedKey: '', finalStatus: 'idle', steps: [] })
        }
      />
    </div>
  );
}
