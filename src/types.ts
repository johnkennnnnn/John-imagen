export type UserRole = 'super_admin' | 'admin' | 'user';
export type UserStatus = 'active' | 'suspended';
export type KeyStatus = 'pending' | 'active' | 'rejected';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
}

export interface ManagedUser extends AuthUser {
  pendingKeyCount: number;
  activeKeyCount: number;
  totalKeyCount: number;
  channelCount: number;
}

export interface PermissionCheckItem {
  id:
    | 'token_valid'
    | 'account_verified'
    | 'gateway_read'
    | 'gateway_edit'
    | 'secrets_store_edit'
    | 'gateway_run'
    | 'relay_provider_reachable'
    | 'byok_key_linked';
  label: string;
  description: string;
  passed: boolean | null;
  hint: string;
  source: 'live' | 'not_configured';
  checkedAt?: string;
}

export interface GatewayConfigView {
  accountId: string;
  gatewayId: string;
  adminTokenMasked: string;
  hasAdminToken: boolean;
  runtimeTokenMasked: string;
  hasRuntimeToken: boolean;
  defaultRelayUrl: string;
  defaultProviderSlug: string;
  lastVerifiedAt: string | null;
  checklist: PermissionCheckItem[];
  encryptionPersistent: boolean;
  videoUrl: string;
  videoTitle: string;
}

export interface ChannelItem {
  id: string;
  userId: string;
  ownerName?: string;
  name: string;
  description: string;
  environment: 'production' | 'staging' | 'development' | 'research' | 'client';
  defaultModel: string;
  createdAt: string;
  totalKeys: number;
  activeKeys: number;
  pendingKeys: number;
  rejectedKeys: number;
  totalRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface RelayKeyItem {
  id: string;
  channelId: string;
  channelName?: string;
  userId: string;
  ownerName?: string;
  ownerEmail?: string;
  alias: string;
  providerSlug: string;
  maskedKey: string;
  relayBaseUrl: string;
  assignedModel: string;
  status: KeyStatus;
  rejectionReason: string | null;
  cfSecretName?: string | null;
  requestsCount: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  lastTestStatus: string | null;
  lastTestAt: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface ApprovalStepLog {
  step: string;
  detail: string;
  status: 'pending' | 'running' | 'success' | 'error';
  timestamp: string;
}

export interface UsageDailyPoint {
  date: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface UsageBreakdownRow {
  label: string;
  sublabel?: string;
  requests: number;
  totalTokens: number;
  costUsd: number;
  sharePct: number;
}

export interface UsageResponse {
  sourceLabel: string;
  telemetryMode: string;
  rangeDays: number;
  cfConfigured?: boolean;
  lastSyncedAt?: string | null;
  syncError?: string | null;
  summary: {
    totalRequests: number;
    totalTokens: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    estimatedCostUsd: number;
    activeKeys: number;
    activeChannels: number;
  };
  daily: UsageDailyPoint[];
  byChannel: UsageBreakdownRow[];
  byModel: UsageBreakdownRow[];
  byKey: UsageBreakdownRow[];
  users?: Array<{ id: string; fullName: string; email: string }>;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning';
  isRead: boolean;
  createdAt: string;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  model: string;
  content: string;
  toolTrace?: Array<{ name: string; summary: string }>;
  createdAt: string;
}

export interface OverviewStats {
  gatewayStatus: 'Active' | 'Needs Verification' | 'Setup Required';
  verifiedTicks?: number;
  totalTicks?: number;
  totalRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
  activeChannels: number;
  activeKeys: number;
  pendingKeys: number;
  totalUsers?: number;
  videoUrl: string;
  videoTitle: string;
}

export interface ModelOption {
  id: string;
  label: string;
  group: 'Gemini 4' | 'Gemini 3';
  note: string;
}

export const GEMINI_MODELS: ModelOption[] = [
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', group: 'Gemini 4', note: 'Deep reasoning & auditing' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', group: 'Gemini 4', note: 'Complex engineering' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', group: 'Gemini 4', note: 'Balanced speed & reasoning' },
  { id: 'gemini-helium', label: 'Gemini Helium', group: 'Gemini 4', note: 'Fast default model' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', group: 'Gemini 3', note: 'High-throughput routing' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', group: 'Gemini 3', note: 'Low-latency lightweight' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (Preview)', group: 'Gemini 3', note: 'Preview reasoning model' },
];
