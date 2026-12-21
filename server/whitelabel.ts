import net from 'node:net';

// Strict white-label isolation filter applied to every non-super_admin response, notification, and AI output.
const CLOUDFLARE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/https?:\/\/[a-z0-9.-]*cloudflare\.com[^\s"'`]*/gi, 'https://gateway.platform.internal'],
  [/\bcloudflare\s+ai\s+gateway\b/gi, 'AI Gateway'],
  [/\bcloudflare\s+secrets\s+store\b/gi, 'Secure Key Vault'],
  [/\baccount\s+secrets\s+store\b/gi, 'Secure Key Vault'],
  [/\bsecrets\s+store\b/gi, 'Secure Key Vault'],
  [/\bcloudflare\s+workers?\b/gi, 'Gateway Engine'],
  [/\bcloudflare\b/gi, 'Gateway Engine'],
  [/\bcf-aig-[a-z0-9_-]*/gi, 'gw-header'],
  [/\bcf_secret_name\b/gi, 'vault_ref'],
  [/\bbyok\s+storage\b/gi, 'Secure Key Vault'],
];

export function stripVendorTerms(text: string): string {
  if (!text) return '';
  let result = text;
  for (const [pattern, replacement] of CLOUDFLARE_REPLACEMENTS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function sanitizeDeepForUser<T>(value: T): T {
  if (typeof value === 'string') {
    return stripVendorTerms(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDeepForUser(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.toLowerCase().includes('cloudflare') || k === 'cfSecretName' || k === 'cf_secret_name') {
        continue;
      }
      out[k] = sanitizeDeepForUser(v);
    }
    return out as T;
  }
  return value;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIpv4(normalized.slice(7));
  }
  return false;
}

export function validateRelayHttpsUrl(rawUrl: string): { valid: boolean; url?: URL; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Relay Base URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Relay Base URL must be a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Relay Base URL must use HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { valid: false, error: 'Internal or loopback hostnames are not permitted.' };
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4 && isPrivateIpv4(host)) {
    return { valid: false, error: 'Private IP addresses are not permitted.' };
  }
  if (ipVersion === 6 && isPrivateIpv6(host)) {
    return { valid: false, error: 'Private IPv6 addresses are not permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Embedded URL credentials are not permitted.' };
  }
  return { valid: true, url: parsed };
}

export function suggestProviderSlug(name: string): string {
  return (name || 'custom-relay')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'custom-relay';
}

export function validateVideoUrl(rawUrl: string): { valid: boolean; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { valid: true };
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//')
      ? { valid: false, error: 'Protocol-relative video URLs are not allowed.' }
      : { valid: true };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'Video URL must use https:// or http://.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, error: 'Video URL must be a valid web link.' };
  }
}
