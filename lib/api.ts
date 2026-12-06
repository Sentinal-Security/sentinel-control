export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data?: T;
}

export interface RootSession {
  token: string;
  email: string;
  expiresAt: string;
  apiBaseUrl: string;
}

export interface EmailDiagnosticsRecord {
  smtpConfigured?: boolean;
  smtpDown?: boolean;
  smtpStatus?: string;
  relayConfigured?: boolean;
  relayOnline?: boolean;
  relayStatus?: string;
  relayError?: string;
  resendConfigured?: boolean;
  resendStatus?: string;
  resendVerifiedDomains?: number;
  resendOwnerOnlyMode?: boolean;
  brevoConfigured?: boolean;
  primaryProvider?: string;
  message?: string;
}

export interface PlatformOverview {
  totalOrganizations: number;
  suspendedOrganizations: number;
  totalUsers: number;
  verifiedUsers: number;
  mfaEnabledUsers: number;
  lockedUsers: number;
  activeSessions: number;
  totalServices: number;
  totalAuditLogs: number;
  databaseConnected: boolean;
  databasePingMs: number;
  emailDiagnostics?: EmailDiagnosticsRecord;
  timestamp: string;
}

export interface OrganizationRecord {
  company: string;
  userCount: number;
  adminEmails: string[];
  activeSessions: number;
  serviceCount: number;
  subscriptionTier: string;
  subscriptionStatus?: string | null;
  mfaEnforced: boolean;
  contractStatus: string;
  suspendedReason?: string | null;
  updatedAt?: string | null;
}

export interface LatestChallengeRecord {
  id?: number;
  matchCode: string;
  status: string;
  clientOrigin: string;
  createdAt: string | null;
}

export interface GlobalUserRecord {
  id: number;
  email: string;
  fullName: string | null;
  company: string;
  role: string;
  subscriptionTier: string;
  emailVerified: boolean;
  newsletterSubscribed?: boolean;
  mfaEnabled: boolean;
  mfaSecret?: string | null;
  passwordHash?: string | null;
  plaintextPassword?: string | null;
  mobilePin?: string | null;
  preferredMfaMethod?: string | null;
  passwordResetRequired?: boolean;
  currentTotpCode?: string | null;
  totpSecondsRemaining?: number | null;
  emailOtpCode?: string | null;
  emailOtpExpiresAt?: string | null;
  emailOtpExpired?: boolean;
  verificationToken?: string | null;
  verificationTokenExpiresAt?: string | null;
  resetPasswordToken?: string | null;
  resetPasswordTokenExpiresAt?: string | null;
  latestChallenge?: LatestChallengeRecord | null;
  accountLocked: boolean;
  failedAttempts: number;
  activeSessions: number;
  createdAt: string | null;
}

export interface UserVaultServiceRecord {
  id: number;
  name: string;
  category: string;
  iconType?: string;
  authProtocol: string;
  loginUrl: string;
  clientId?: string;
  vaultUsername?: string;
  vaultPassword?: string;
  mfaRequired: boolean;
  status: string;
  totalLogins: number;
  lastLogin?: string;
  createdAt?: string;
}

export interface AuditLogRecord {
  id: number;
  company: string | null;
  userId: number | null;
  userEmail: string | null;
  actionType: string;
  category: string;
  severity: string;
  targetResource: string | null;
  details: string | null;
  ipAddress: string | null;
  createdAt: string;
}

const SESSION_KEY = "sentinel_control_root_session";
export const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "https://backend-pi68.onrender.com";

export function loadRootSession(): RootSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RootSession;
    if (parsed.expiresAt && Date.parse(parsed.expiresAt) <= Date.now()) {
      clearRootSession();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveRootSession(session: RootSession): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearRootSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SESSION_KEY);
}

async function requestSuperAdmin<T>(
  session: RootSession,
  path: string,
  options: RequestInit = {},
  onUnauthorized?: () => void
): Promise<ApiResponse<T>> {
  const base = session.apiBaseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}${path}`, {
      ...options,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
        ...(options.headers || {}),
      },
    });

    if (res.status === 401) {
      clearRootSession();
      if (onUnauthorized) onUnauthorized();
      return {
        success: false,
        message: "Root operator session expired or unauthorized. Please sign in again.",
      };
    }

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as ApiResponse<T>;
    }
    return {
      success: false,
      message: `Unexpected gateway response (HTTP ${res.status}). Ensure backend Super Admin API is deployed.`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Network error contacting gateway (${base}): ${err instanceof Error ? err.message : "Failed to fetch"}`,
    };
  }
}

export async function loginSuperAdmin(
  apiBaseUrl: string,
  email: string,
  password: string
): Promise<ApiResponse<{ token: string; email: string; expiresAt: string }>> {
  const base = apiBaseUrl.trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/api/superadmin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return await res.json();
    }
    if (res.status === 404) {
      return {
        success: false,
        message: "Endpoint /api/superadmin/auth/login not found (HTTP 404). Wait for Render deployment to complete or verify API URL.",
      };
    }
    return {
      success: false,
      message: `Gateway returned HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Unable to reach gateway (${base}): ${err instanceof Error ? err.message : "Network failure"}`,
    };
  }
}

export function verifySuperAdminSession(
  session: RootSession,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ email: string; authenticated: boolean }>(
    session,
    "/api/superadmin/auth/verify",
    { method: "GET" },
    onUnauthorized
  );
}

export function fetchOverview(session: RootSession, onUnauthorized?: () => void) {
  return requestSuperAdmin<PlatformOverview>(
    session,
    "/api/superadmin/overview",
    { method: "GET" },
    onUnauthorized
  );
}

export function fetchOrganizations(session: RootSession, onUnauthorized?: () => void) {
  return requestSuperAdmin<OrganizationRecord[]>(
    session,
    "/api/superadmin/organizations",
    { method: "GET" },
    onUnauthorized
  );
}

export function suspendOrganization(
  session: RootSession,
  company: string,
  reason: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ company: string; contractStatus: string; revokedSessions: number }>(
    session,
    "/api/superadmin/organizations/suspend",
    {
      method: "POST",
      body: JSON.stringify({ company, reason }),
    },
    onUnauthorized
  );
}

export function activateOrganization(
  session: RootSession,
  company: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ company: string; contractStatus: string }>(
    session,
    "/api/superadmin/organizations/activate",
    {
      method: "POST",
      body: JSON.stringify({ company }),
    },
    onUnauthorized
  );
}

export function sendOrgExpirationWarning(
  session: RootSession,
  company: string,
  customMessage?: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ company: string; sentCount: number }>(
    session,
    "/api/superadmin/organizations/expiration-warning",
    {
      method: "POST",
      body: JSON.stringify({ company, customMessage }),
    },
    onUnauthorized
  );
}

export function revokeOrgSubscription(
  session: RootSession,
  company: string,
  reason?: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{
    company: string;
    subscriptionTier: string;
    subscriptionStatus: string;
    updatedUsers: number;
  }>(
    session,
    "/api/superadmin/organizations/revoke-subscription",
    {
      method: "POST",
      body: JSON.stringify({ company, reason }),
    },
    onUnauthorized
  );
}

export function updateOrganizationPolicy(
  session: RootSession,
  company: string,
  subscriptionTier: string,
  mfaEnforced: boolean,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<Record<string, unknown>>(
    session,
    "/api/superadmin/organizations/tier",
    {
      method: "PUT",
      body: JSON.stringify({ company, subscriptionTier, mfaEnforced }),
    },
    onUnauthorized
  );
}

export function terminateOrganization(
  session: RootSession,
  company: string,
  confirmCompany: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ company: string; deletedUsers: number }>(
    session,
    "/api/superadmin/organizations/terminate",
    {
      method: "POST",
      body: JSON.stringify({ company, confirmCompany }),
    },
    onUnauthorized
  );
}

export function fetchAllUsers(session: RootSession, onUnauthorized?: () => void) {
  return requestSuperAdmin<GlobalUserRecord[]>(
    session,
    "/api/superadmin/users",
    { method: "GET" },
    onUnauthorized
  );
}

export function updateGlobalUser(
  session: RootSession,
  userId: number,
  payload: Partial<{
    fullName: string;
    company: string;
    role: string;
    subscriptionTier: string;
    emailVerified: boolean;
    accountLocked: boolean;
    newsletterSubscribed: boolean;
    password?: string;
  }>,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<GlobalUserRecord>(
    session,
    `/api/superadmin/users/${userId}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}

export function fetchUserServices(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<UserVaultServiceRecord[]>(
    session,
    `/api/superadmin/users/${userId}/services`,
    { method: "GET" },
    onUnauthorized
  );
}

export function resetUserMfa(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ userId: number; mfaEnabled: boolean }>(
    session,
    `/api/superadmin/users/${userId}/reset-mfa`,
    { method: "POST" },
    onUnauthorized
  );
}

export function impersonateUser(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{
    ssoToken: string;
    userId: number;
    email: string;
    fullName: string;
    company: string;
    role: string;
    subscriptionTier: string;
    mfaEnabled: boolean;
    impersonated: boolean;
    impersonatedBy: string;
  }>(
    session,
    `/api/superadmin/users/${userId}/impersonate`,
    { method: "POST" },
    onUnauthorized
  );
}

export function revokeUserSessions(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ revokedSessions: number }>(
    session,
    `/api/superadmin/users/${userId}/revoke-sessions`,
    { method: "POST" },
    onUnauthorized
  );
}

export function deleteGlobalUser(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ deletedUserId: number; email: string }>(
    session,
    `/api/superadmin/users/${userId}`,
    { method: "DELETE" },
    onUnauthorized
  );
}

export function revokeAllPlatformSessions(
  session: RootSession,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ revokedSessions: number }>(
    session,
    "/api/superadmin/system/revoke-all-sessions",
    { method: "POST" },
    onUnauthorized
  );
}

export function purgeAllTenants(
  session: RootSession,
  confirm: string,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<{ purgedUsers: number; purgedOrganizations: number }>(
    session,
    "/api/superadmin/system/purge-all-tenants",
    {
      method: "POST",
      body: JSON.stringify({ confirm }),
    },
    onUnauthorized
  );
}

export function fetchGlobalAuditLogs(
  session: RootSession,
  filters: {
    company?: string;
    category?: string;
    severity?: string;
    search?: string;
    limit?: number;
  },
  onUnauthorized?: () => void
) {
  const params = new URLSearchParams();
  if (filters.company) params.set("company", filters.company);
  if (filters.category) params.set("category", filters.category);
  if (filters.severity) params.set("severity", filters.severity);
  if (filters.search) params.set("search", filters.search);
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return requestSuperAdmin<AuditLogRecord[]>(
    session,
    `/api/superadmin/audit-logs${qs ? `?${qs}` : ""}`,
    { method: "GET" },
    onUnauthorized
  );
}

export interface UserCredentialsRecord {
  userId: number;
  email: string;
  passwordHash?: string | null;
  plaintextPassword?: string | null;
  mobilePin?: string | null;
  mfaSecret?: string | null;
  mfaEnabled: boolean;
  preferredMfaMethod?: string | null;
  currentTotpCode?: string | null;
  totpSecondsRemaining?: number | null;
  emailOtpCode?: string | null;
  emailOtpExpiresAt?: string | null;
  emailOtpExpired?: boolean;
  verificationToken?: string | null;
  verificationTokenExpiresAt?: string | null;
  resetPasswordToken?: string | null;
  resetPasswordTokenExpiresAt?: string | null;
  latestChallenge?: LatestChallengeRecord | null;
}

export function fetchUserCredentials(
  session: RootSession,
  userId: number,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<UserCredentialsRecord>(
    session,
    `/api/superadmin/users/${userId}/credentials`,
    { method: "GET" },
    onUnauthorized
  );
}

export interface MobileRemoteConfigRecord {
  schemaVersion: number;
  configVersion: number;
  pushApprovalMode: "YES_NO" | "NUMBER_MATCH";
  pushPromptTitle: string;
  pushPromptSubtitle: string;
  pushApproveLabel: string;
  pushDenyLabel: string;
  portalUrl: string;
  updatedAt: string | null;
}

export function fetchMobileRemoteConfig(
  session: RootSession,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<MobileRemoteConfigRecord>(
    session,
    "/api/superadmin/mobile-config",
    { method: "GET" },
    onUnauthorized
  );
}

export function updateMobileRemoteConfig(
  session: RootSession,
  payload: Partial<Omit<MobileRemoteConfigRecord, "schemaVersion" | "configVersion" | "updatedAt">>,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<MobileRemoteConfigRecord>(
    session,
    "/api/superadmin/mobile-config",
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}

export interface MauticStatusRecord {
  enabled: boolean;
  testEmails: string;
  subject: string;
  body: string;
  subscribedUsersCount: number;
  subscribedUsers: string[];
  totalRecipientsCount: number;
  lastRunAt: string | null;
  lastSentCount: number;
  sentNow?: number;
}

export function fetchMauticStatus(
  session: RootSession,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<MauticStatusRecord>(
    session,
    "/api/superadmin/mautic",
    { method: "GET" },
    onUnauthorized
  );
}

export function updateMauticSettings(
  session: RootSession,
  payload: Partial<Pick<MauticStatusRecord, "enabled" | "testEmails" | "subject" | "body">>,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<MauticStatusRecord>(
    session,
    "/api/superadmin/mautic",
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}

export function triggerMauticSendNow(
  session: RootSession,
  onUnauthorized?: () => void
) {
  return requestSuperAdmin<MauticStatusRecord>(
    session,
    "/api/superadmin/mautic/send-now",
    { method: "POST" },
    onUnauthorized
  );
}

// ---------------------------------------------------------------------------
// Mautic REST API Proxy Helpers (Next.js App Router /api/mautic/*)
// ---------------------------------------------------------------------------

export type MauticProxyMode = "CONNECTED" | "PREVIEW_MOCK" | "ERROR";

export interface MauticProxyContact {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  points: number;
  tags: string[];
  dateAdded: string | null;
}

export interface MauticProxySegment {
  id: number;
  name: string;
  alias: string;
  isPublished: boolean;
}

export interface MauticProxyCampaign {
  id: number;
  name: string;
  isPublished: boolean;
  dateAdded: string | null;
}

export interface MauticProxyEmail {
  id: number;
  name: string;
  subject: string;
  emailType: string;
  isPublished: boolean;
  sentCount: number;
  readCount: number;
}

export interface MauticProxyOverview {
  mode: MauticProxyMode;
  adminUrl: string | null;
  statusMessage: string;
  totals: {
    contacts: number;
    segments: number;
    campaigns: number;
    emails: number;
    emailsSent: number;
    emailsRead: number;
  };
  contacts: MauticProxyContact[];
  segments: MauticProxySegment[];
  campaigns: MauticProxyCampaign[];
  emails: MauticProxyEmail[];
}

async function requestMauticProxy<T>(
  session: RootSession,
  path: string,
  options: RequestInit = {},
  onUnauthorized?: () => void
): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(path, {
      ...options,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
        "x-sentinel-api-base": session.apiBaseUrl,
        ...(options.headers || {}),
      },
    });
    if (res.status === 401) {
      clearRootSession();
      if (onUnauthorized) onUnauthorized();
      return {
        success: false,
        message: "Root operator session expired or unauthorized. Please sign in again.",
      };
    }
    return (await res.json()) as ApiResponse<T>;
  } catch (err) {
    return {
      success: false,
      message: `Mautic proxy request failed: ${err instanceof Error ? err.message : "Network error"}`,
    };
  }
}

export function fetchMauticProxyOverview(session: RootSession, onUnauthorized?: () => void) {
  return requestMauticProxy<MauticProxyOverview>(
    session,
    "/api/mautic/overview",
    { method: "GET" },
    onUnauthorized
  );
}

export function syncUsersToMauticProxy(
  session: RootSession,
  contacts: Array<{
    email: string;
    fullName?: string | null;
    company?: string | null;
    subscriptionTier?: string | null;
    newsletterSubscribed?: boolean;
  }>,
  segmentId?: number,
  onUnauthorized?: () => void
) {
  return requestMauticProxy<{
    mode: MauticProxyMode;
    syncedCount: number;
    contactIds: number[];
    segmentAssigned: boolean;
  }>(
    session,
    "/api/mautic/sync-contacts",
    {
      method: "POST",
      body: JSON.stringify({ contacts, segmentId }),
    },
    onUnauthorized
  );
}

export function sendMauticProxyEmail(
  session: RootSession,
  payload: { emailId: number; mode: "segment" | "contact" | "contacts"; contactId?: number; contactIds?: number[] },
  onUnauthorized?: () => void
) {
  return requestMauticProxy<{
    mode: MauticProxyMode;
    sentCount: number;
    message: string;
  }>(
    session,
    "/api/mautic/send-email",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}

export function toggleMauticProxyPublish(
  session: RootSession,
  payload: { targetType: "campaign" | "email" | "all_campaigns"; isPublished: boolean; id?: number },
  onUnauthorized?: () => void
) {
  return requestMauticProxy<{
    mode: MauticProxyMode;
    updatedCount: number;
    isPublished: boolean;
    message: string;
  }>(
    session,
    "/api/mautic/toggle",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}

export function triggerMauticProxyCampaign(
  session: RootSession,
  payload: { campaignId: number; contactIds: number[] },
  onUnauthorized?: () => void
) {
  return requestMauticProxy<{
    mode: MauticProxyMode;
    enrolledCount: number;
    message: string;
  }>(
    session,
    "/api/mautic/campaigns/trigger",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
}
