import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Loader2, Send, Trash2, Wrench } from 'lucide-react';
import { ModelSelector } from '../components/ModelSelector';
import { apiFetch } from '../lib/api';
import type { AgentMessage, AuthUser } from '../types';

interface AgentPageProps {
  token: string;
  user: AuthUser;
  selectedModel: string;
  onModelChange: (model: string) => void;
}

export function AgentPage({ token, user, selectedModel, onModelChange }: AgentPageProps) {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const isSuperAdmin = user.role === 'super_admin';

  const quickPrompts = isSuperAdmin
    ? [
        'Inspect my latest Cloudflare permission checklist and explain any missing items.',
        'Summarize all pending user relay keys awaiting approval.',
        'Validate https://api.openai.com/v1 and suggest a clean provider slug.',
      ]
    : [
        'Summarize my Platform Usage & Consumption totals.',
        'Validate https://api.openai.com/v1 and suggest a clean key alias.',
        'Test HTTPS reachability for https://api.anthropic.com/v1',
      ];

  useEffect(() => {
    const loadHistory = async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{ messages: AgentMessage[] }>('/api/agent/history', {}, token);
        setMessages(res.messages);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load agent history.');
      } finally {
        setLoading(false);
      }
    };
    void loadHistory();
  }, [token]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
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
      setError(err instanceof Error ? err.message : 'Agent request failed.');
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleClear = async () => {
    try {
      await apiFetch('/api/agent/history', { method: 'DELETE' }, token);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear history.');
    }
  };

  return (
    <div className="flex h-[calc(100vh-9.5rem)] min-h-[520px] flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-slate-900/60">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              AI Agent
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isSuperAdmin
                ? 'Permission diagnostics, pending key inspection, and relay validation.'
                : 'Relay HTTPS validation, slug suggestions, and Platform Usage summaries.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="w-56">
            <ModelSelector value={selectedModel} onChange={onModelChange} compact />
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClear()}
              title="Clear conversation"
              className="rounded-lg border border-slate-200 p-2 text-slate-500 transition-colors hover:border-rose-500 hover:text-rose-500 dark:border-slate-700 dark:text-slate-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Chat Transcript */}
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
            Loading conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto max-w-2xl py-8 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
              <Bot className="h-6 w-6" />
            </div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {isSuperAdmin ? 'Ready to assist with gateway operations' : 'How can I help with your AI Gateway?'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              Raw secrets and API keys are never sent to the AI model. Choose a prompt below or ask anything about your workspace.
            </p>
            <div className="mt-6 grid gap-2.5 text-left sm:grid-cols-3">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 transition-colors hover:border-cyan-500/60 hover:bg-cyan-500/5 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:border-cyan-500/50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-2xl rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-cyan-600 text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-200'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.content}</div>
                {m.toolTrace && m.toolTrace.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                    {m.toolTrace.map((t, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400"
                      >
                        <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-cyan-500" />
                        <span>
                          {t.name}: {t.summary}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div
                  className={`mt-1.5 font-mono text-[10px] ${
                    m.role === 'user' ? 'text-cyan-100/80' : 'text-slate-400'
                  }`}
                >
                  {m.model}
                </div>
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
            <span>Running with {selectedModel}...</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="border-t border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              isSuperAdmin
                ? 'Ask to check permissions, inspect pending keys, or validate a relay URL...'
                : 'Ask to validate a relay URL, test reachability, or check Platform Usage...'
            }
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-500 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
