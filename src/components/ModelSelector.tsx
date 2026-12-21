import { useState } from 'react';
import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { GEMINI_MODELS } from '../types';

interface ModelSelectorProps {
  value: string;
  onChange: (model: string) => void;
  compact?: boolean;
  label?: string;
}

export function ModelSelector({ value, onChange, compact = false, label }: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');

  const matched = GEMINI_MODELS.find((m) => m.id === value);
  const displayLabel = matched ? matched.label : value || 'Select model';

  return (
    <div className="relative">
      {label && (
        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
          {label}
        </label>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white text-left transition-colors hover:border-cyan-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 dark:border-slate-700/80 dark:bg-slate-900/90 dark:hover:border-cyan-400/60 ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-sm'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <span className="truncate font-medium text-slate-900 dark:text-slate-100">
            {displayLabel}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-0 z-40 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700/80 dark:bg-slate-900">
            {(['Gemini 4', 'Gemini 3'] as const).map((group) => (
              <div key={group} className="mb-2 last:mb-1">
                <div className="px-2 py-1 text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">
                  {group}
                </div>
                {GEMINI_MODELS.filter((m) => m.group === group).map((model) => {
                  const active = model.id === value;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => {
                        onChange(model.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'bg-cyan-500/10 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{model.label}</div>
                        <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {model.id} · {model.note}
                        </div>
                      </div>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />}
                    </button>
                  );
                })}
              </div>
            ))}

            <div className="mt-2 border-t border-slate-200 pt-2 dark:border-slate-800">
              <div className="mb-1 px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Custom model ID
              </div>
              <div className="flex items-center gap-1.5 px-1">
                <input
                  type="text"
                  value={customDraft}
                  onChange={(e) => setCustomDraft(e.target.value)}
                  placeholder="e.g. relay-model-v2"
                  className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    const cleaned = customDraft.trim();
                    if (cleaned) {
                      onChange(cleaned);
                      setCustomDraft('');
                      setOpen(false);
                    }
                  }}
                  className="whitespace-nowrap rounded-md bg-cyan-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-cyan-500"
                >
                  Use
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
