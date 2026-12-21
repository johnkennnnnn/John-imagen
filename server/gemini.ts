import { GoogleGenAI } from '@google/genai';
import type { AuthUser } from '../src/types.ts';
import { pingRelayHttps } from './cloudflare.ts';
import { db, getChecklist } from './db.ts';
import { stripVendorTerms, suggestProviderSlug, validateRelayHttpsUrl } from './whitelabel.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildSystemInstruction(user: AuthUser): string {
  if (user.role === 'super_admin') {
    return `You are the AI Gateway Hub Operations Agent assisting the Super Admin (${user.fullName}).
You have read-only diagnostic tools to inspect Cloudflare permission checklist results, list pending relay key metadata (never raw secrets or tokens), validate custom relay HTTPS URLs, suggest clean provider slugs, and run lightweight HTTPS reachability pings.
Security rule: You never receive raw Cloudflare API tokens or raw relay API keys, and you must never ask the user to paste raw secret keys into chat. Tell them to enter credentials inside the protected Cloudflare Settings or Channel Key forms.
Be concise, technical, direct, and actionable. Format with plain short paragraphs and simple bullet lines.`;
  }

  return `You are the AI Gateway Hub Assistant helping an approved platform member (${user.fullName}).
CRITICAL WHITE-LABEL RULE:
- NEVER mention Cloudflare, Cloudflare AI Gateway, Cloudflare Workers, Secrets Store, or third-party backend infrastructure names under any circumstances. Even if asked directly about what powers the backend, state clearly that this platform runs on our proprietary "AI Gateway", "Gateway Engine", and "Secure Key Vault".
- You can help validate relay HTTPS base URLs, suggest clean provider slugs/aliases, run lightweight endpoint reachability pings, and summarize the user's own Platform Usage & Consumption.
- Never ask users to paste raw API keys into chat. Direct them to submit keys through the Channels form for admin review.
Be concise, helpful, and crisp.`;
}

function formatModelForApi(selectedModel: string): string {
  const trimmed = (selectedModel || 'gemini-helium').trim();
  if (trimmed === 'gemini-3.1-pro') return 'gemini-3.1-pro-preview';
  return trimmed;
}

export async function runAgentChat(params: {
  user: AuthUser;
  model: string;
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<{
  reply: string;
  modelUsed: string;
  toolTrace: Array<{ name: string; summary: string }>;
}> {
  const ai = getGeminiClient();
  const isSuperAdmin = params.user.role === 'super_admin';
  const modelUsed = formatModelForApi(params.model);
  const systemInstruction = buildSystemInstruction(params.user);
  const toolTrace: Array<{ name: string; summary: string }> = [];

  const commonTools = [
    {
      type: 'function' as const,
      name: 'validate_relay_url',
      description: 'Validates a custom relay HTTPS base URL and suggests a clean provider slug.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The HTTPS base URL to validate.' },
          alias: { type: 'string', description: 'Optional friendly alias name to convert into a provider slug.' },
        },
        required: ['url'],
      },
    },
    {
      type: 'function' as const,
      name: 'test_relay_ping',
      description: 'Runs a lightweight HTTPS HEAD reachability ping against a relay endpoint (no credentials sent).',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The HTTPS relay base URL to ping.' },
        },
        required: ['url'],
      },
    },
    {
      type: 'function' as const,
      name: 'get_my_usage_summary',
      description: 'Returns Platform Usage & Consumption totals scoped strictly to the signed-in user.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  ];

  const adminTools = isSuperAdmin
    ? [
        {
          type: 'function' as const,
          name: 'get_permission_checklist',
          description: 'Inspects the latest 8-point Cloudflare permission checklist results and fix hints (no tokens exposed).',
          parameters: { type: 'object', properties: {} },
        },
        {
          type: 'function' as const,
          name: 'get_pending_key_summary',
          description: 'Returns sanitized metadata for user-submitted relay keys awaiting approval (zero raw secrets).',
          parameters: { type: 'object', properties: {} },
        },
      ]
    : [];

  const tools = [...commonTools, ...adminTools];

  const priorSteps = params.history.slice(-10).map((m) =>
    m.role === 'user'
      ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.content }] }
      : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.content }] }
  );

  const sanitizedUserMessage = isSuperAdmin ? params.message : stripVendorTerms(params.message);

  const inputTurn1 = [
    ...priorSteps,
    { type: 'user_input' as const, content: [{ type: 'text' as const, text: sanitizedUserMessage }] },
  ];

  const interaction1 = await ai.interactions.create({
    model: modelUsed,
    input: inputTurn1,
    system_instruction: systemInstruction,
    tools,
    store: false,
  });

  const functionCalls = (interaction1.steps ?? []).filter(
    (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
  );

  let finalText = interaction1.output_text ?? '';

  if (functionCalls.length > 0) {
    const resultSteps = await Promise.all(
      functionCalls.map(async (call) => {
        const args = (call.arguments || {}) as Record<string, unknown>;
        let output: Record<string, unknown>;

        if (call.name === 'validate_relay_url') {
          const url = String(args.url || '');
          const alias = String(args.alias || '');
          const check = validateRelayHttpsUrl(url);
          output = {
            valid: check.valid,
            origin: check.url?.origin ?? null,
            error: check.error ?? null,
            suggestedSlug: suggestProviderSlug(alias || check.url?.hostname || 'custom-relay'),
          };
          toolTrace.push({
            name: 'validate_relay_url',
            summary: check.valid
              ? `Valid HTTPS origin (${check.url!.origin}) · slug: ${String(output.suggestedSlug)}`
              : `Invalid URL: ${String(check.error)}`,
          });
        } else if (call.name === 'test_relay_ping') {
          const url = String(args.url || '');
          const ping = await pingRelayHttps(url);
          output = { ...ping };
          toolTrace.push({
            name: 'test_relay_ping',
            summary: ping.detail,
          });
        } else if (call.name === 'get_my_usage_summary') {
          const row = db
            .prepare(`
              SELECT COUNT(*) as requests,
                     COALESCE(SUM(tokens_in + tokens_out), 0) as tokens,
                     COALESCE(SUM(cost_usd), 0) as cost_usd
              FROM cf_usage_logs WHERE user_id = ?
            `)
            .get(params.user.id) as { requests: number; tokens: number; cost_usd: number };
          const keyStats = db
            .prepare(`
              SELECT COUNT(*) as total,
                     SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active,
                     SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
              FROM relay_keys WHERE user_id = ?
            `)
            .get(params.user.id) as { total: number; active: number | null; pending: number | null };
          output = {
            label: 'Platform Usage & Consumption',
            requests: row.requests,
            totalTokens: row.tokens,
            estimatedCostUsd: Number(row.cost_usd.toFixed(4)),
            activeKeys: keyStats.active || 0,
            pendingKeys: keyStats.pending || 0,
          };
          toolTrace.push({
            name: 'get_my_usage_summary',
            summary: `${row.requests} requests · ${row.tokens.toLocaleString()} tokens · $${Number(row.cost_usd).toFixed(2)}`,
          });
        } else if (call.name === 'get_permission_checklist' && isSuperAdmin) {
          const checklist = getChecklist();
          const passed = checklist.filter((i) => i.passed === true).length;
          output = {
            passedCount: passed,
            totalCount: checklist.length,
            items: checklist.map((i) => ({ id: i.id, label: i.label, passed: i.passed, hint: i.hint })),
          };
          toolTrace.push({
            name: 'get_permission_checklist',
            summary: `Inspected checklist: ${passed}/${checklist.length} verified`,
          });
        } else if (call.name === 'get_pending_key_summary' && isSuperAdmin) {
          const rows = db
            .prepare(`
              SELECT rk.alias, rk.provider_slug, rk.masked_key, rk.relay_base_url, rk.assigned_model,
                     u.full_name as owner_name, u.email as owner_email, c.name as channel_name
              FROM relay_keys rk
              JOIN users u ON u.id = rk.user_id
              JOIN channels c ON c.id = rk.channel_id
              WHERE rk.status = 'pending'
              ORDER BY rk.created_at DESC
              LIMIT 20
            `)
            .all() as Array<Record<string, unknown>>;
          output = { pendingCount: rows.length, keys: rows };
          toolTrace.push({
            name: 'get_pending_key_summary',
            summary: `Retrieved ${rows.length} pending key metadata record${rows.length === 1 ? '' : 's'}`,
          });
        } else {
          output = { error: 'Tool unavailable for this role.' };
        }

        return {
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(output),
        };
      })
    );

    const interaction2 = await ai.interactions.create({
      model: modelUsed,
      input: [...inputTurn1, ...(interaction1.steps ?? []), ...resultSteps],
      system_instruction: systemInstruction,
      tools,
      store: false,
    });
    finalText = interaction2.output_text ?? '';
  }

  const safeReply = isSuperAdmin ? finalText : stripVendorTerms(finalText);
  return {
    reply: safeReply || 'No response text was returned by the model.',
    modelUsed,
    toolTrace,
  };
}

export async function generateApprovalAgentNote(params: {
  alias: string;
  providerSlug: string;
  maskedKey: string;
  relayBaseUrl: string;
  gatewayId: string;
  secretName: string;
  model?: string;
}): Promise<string> {
  try {
    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: formatModelForApi(params.model || 'gemini-helium'),
      system_instruction:
        'You are the AI Gateway Hub orchestration agent. Write a crisp 2-sentence operational confirmation log summarizing a completed BYOK key binding. You only receive sanitized metadata and must never invent secret values.',
      input: `Completed BYOK key binding: alias="${params.alias}", provider_slug="${params.providerSlug}", masked_key="${params.maskedKey}", relay_origin="${new URL(params.relayBaseUrl).origin}", gateway_id="${params.gatewayId}", secret_ref="${params.secretName}". Confirm storage in Secrets Store and gateway binding.`,
      store: false,
    });
    return interaction.output_text?.trim() || `Key "${params.alias}" (${params.maskedKey}) stored as ${params.secretName} and bound to gateway "${params.gatewayId}".`;
  } catch {
    return `Key "${params.alias}" (${params.maskedKey}) stored as ${params.secretName} and bound to gateway "${params.gatewayId}".`;
  }
}
