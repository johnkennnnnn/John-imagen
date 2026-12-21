import { useState, type FormEvent } from 'react';
import { Bot, CheckCircle2, Loader2, Send, X, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AgentMessage, ApprovalStepLog, AuthUser } from '../types';
import { ModelSelector } from './ModelSelector';

interface AgentDrawerProps {
  open: boolean;
  onClose: () => void;
  token: string;
  user: AuthUser;
  selectedModel: string;
  onModelChange: (model: string) => void;
  orchestration?: {
    active: boolean;
    keyAlias: string;
    maskedKey: string;
    finalStatus: 'idle' | 'running' | 'active' | 'error';
    steps: ApprovalStepLog[];
    summary?: string;
    error?: string;
  };
  onClearOrchestration?: () => void;
}

export function AgentDrawer({
  open,
  onClose,
  token,
  user,
  selectedModel,
  onModelChange,
  orchestration,
  onClearOrchestration,
}: AgentDrawerProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  if (!open) return null;

  const isSuperAdmin = user.role === 'super_admin';

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setChatError(null);
    setInput('');
    try {
      const res = await apiFetch<{
        userMessage: AgentMessage;
        assistantMessage: AgentMessage;
      }>(
        '/api/agent/chat',
        {
          method: 'POST',
          body: JSON.stringify({ message: trimmed, model: selectedModel }),
        },
        token
      );
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Agent request failed.');
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0B1221]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <Bot className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-white">
                AI Agent Console
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {isSuperAdmin ? 'Operations & BYOK Orchestrator' : 'AI Gateway Assistant'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Agent drawer"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Model Selector bar */}
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800/80">
          <ModelSelector value={selectedModel} onChange={onModelChange} compact label="Active Model" />
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Orchestration trace section (Super Admin approval runs) */}
          {orchestration && orchestration.active && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/80">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Key Connection Run · {orchestration.keyAlias}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {orchestration.maskedKey}
                  </div>
                </div>
                {onClearOrchestration && orchestration.finalStatus !== 'running' && (
                  <button
                    type="button"
                    onClick={onClearOrchestration}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {orchestration.steps.map((s, idx) => (
                  <div key={`${s.step}-${idx}`} className="flex items-start gap-2.5 text-xs">
                    {s.status === 'running' ? (
                      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-cyan-500" />
                    ) : s.status === 'success' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : s.status === 'error' ? (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                    ) : (
                      <div className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full border border-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-800 dark:text-slate-200">{s.step}</div>
                      <div className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-400">
                        {s.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {orchestration.finalStatus === 'active' && (
                <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  Connected & Active. The account owner has been notified.
                </div>
              )}

              {orchestration.finalStatus === 'error' && orchestration.error && (
                <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {orchestration.error}
                </div>
              )}
            </div>
          )}

          {/* Quick Chat */}
          <div className="space-y-3">
            {messages.length === 0 && !orchestration?.active && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800/80 dark:bg-slate-900/50 dark:text-slate-400">
                {isSuperAdmin
                  ? 'Ask me to inspect your 8-point permission checklist, summarize pending relay keys, validate an HTTPS relay URL, or run a reachability ping.'
                  : 'Ask me to validate your HTTPS relay base URL, suggest a clean key alias, test endpoint reachability, or summarize your Platform Usage.'}
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'ml-8 bg-cyan-600 text-white'
                    : 'mr-4 border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.content}</div>
                {m.toolTrace && m.toolTrace.length > 0 && (
                  <div className="mt-2 space-y-1 border-t border-slate-200/70 pt-2 font-mono text-[10px] text-slate-500 dark:border-slate-700/70 dark:text-slate-400">
                    {m.toolTrace.map((t, idx) => (
                      <div key={idx}>
                        Tool: {t.name} — {t.summary}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
                <span>Thinking with {selectedModel}...</span>
              </div>
            )}

            {chatError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {chatError}
              </div>
            )}
          </div>
        </div>

        {/* Footer input */}
        <form onSubmit={handleSend} className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask the AI Agent..."
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-600 text-white transition-colors hover:bg-cyan-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
