const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "https://backend-pi68.onrender.com";

export interface RelayDispatchContext {
  authHeader: string;
  apiBase: string;
}

export function extractRelayDispatchContext(request: Request): RelayDispatchContext {
  const authHeader = request.headers.get("authorization") || "";
  const rawBase = request.headers.get("x-sentinel-api-base") || DEFAULT_API_BASE_URL;
  return {
    authHeader,
    apiBase: rawBase.trim().replace(/\/+$/, ""),
  };
}

export type MauticConnectionMode = "CONNECTED" | "PREVIEW_MOCK" | "ERROR";

export interface MauticContactItem {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  points: number;
  tags: string[];
  dateAdded: string | null;
}

export interface MauticSegmentItem {
  id: number;
  name: string;
  alias: string;
  isPublished: boolean;
}

export interface MauticCampaignItem {
  id: number;
  name: string;
  isPublished: boolean;
  dateAdded: string | null;
}

export interface MauticEmailItem {
  id: number;
  name: string;
  subject: string;
  emailType: string;
  isPublished: boolean;
  sentCount: number;
  readCount: number;
}

export interface MauticOverviewPayload {
  mode: MauticConnectionMode;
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
  contacts: MauticContactItem[];
  segments: MauticSegmentItem[];
  campaigns: MauticCampaignItem[];
  emails: MauticEmailItem[];
}

export interface SyncUserInput {
  email: string;
  fullName?: string | null;
  company?: string | null;
  subscriptionTier?: string | null;
  newsletterSubscribed?: boolean;
}

interface MauticConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  forceMock: boolean;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedOAuthToken: CachedToken | null = null;

interface MockStore {
  nextContactId: number;
  contacts: MauticContactItem[];
  segments: MauticSegmentItem[];
  campaigns: MauticCampaignItem[];
  emails: MauticEmailItem[];
}

const mockStore: MockStore = {
  nextContactId: 104,
  contacts: [
    {
      id: 101,
      email: "admin@acme-hr.example",
      firstName: "Alice",
      lastName: "Mercer",
      company: "Acme HR",
      points: 35,
      tags: ["sentinel-user", "newsletter-opt-in"],
      dateAdded: new Date(Date.now() - 86_400_000 * 4).toISOString(),
    },
    {
      id: 102,
      email: "ops@fintech-pay.example",
      firstName: "Marcus",
      lastName: "Vance",
      company: "FinTech Payroll",
      points: 20,
      tags: ["sentinel-user"],
      dateAdded: new Date(Date.now() - 86_400_000 * 2).toISOString(),
    },
    {
      id: 103,
      email: "sec@nexus-ops.example",
      firstName: "Elena",
      lastName: "Rostova",
      company: "Nexus Ops",
      points: 50,
      tags: ["sentinel-user", "newsletter-opt-in"],
      dateAdded: new Date(Date.now() - 3_600_000 * 6).toISOString(),
    },
  ],
  segments: [
    { id: 1, name: "Sentinel Newsletter Opt-Ins", alias: "sentinel-newsletter", isPublished: true },
    { id: 2, name: "Enterprise & Pro Tenants", alias: "enterprise-pro", isPublished: true },
    { id: 3, name: "MFA Onboarding Cohort", alias: "mfa-onboarding", isPublished: true },
  ],
  campaigns: [
    {
      id: 10,
      name: "Sentinel Security Monthly Digest",
      isPublished: true,
      dateAdded: new Date(Date.now() - 86_400_000 * 10).toISOString(),
    },
    {
      id: 11,
      name: "Zero-Trust MFA Activation Drip",
      isPublished: true,
      dateAdded: new Date(Date.now() - 86_400_000 * 5).toISOString(),
    },
  ],
  emails: [
    {
      id: 21,
      name: "Platform Security & Audit Digest",
      subject: "Sentinel Security - Monthly Platform Digest",
      emailType: "list",
      isPublished: true,
      sentCount: 142,
      readCount: 98,
    },
    {
      id: 22,
      name: "Upgrade to Enterprise Ultra",
      subject: "Unlock Unlimited Federated Apps on Sentinel",
      emailType: "template",
      isPublished: true,
      sentCount: 64,
      readCount: 41,
    },
  ],
};

export function readMauticConfig(env: NodeJS.ProcessEnv = process.env): MauticConfig {
  return {
    baseUrl: (env.MAUTIC_BASE_URL || "").trim().replace(/\/+$/, ""),
    clientId: (env.MAUTIC_CLIENT_ID || "").trim(),
    clientSecret: (env.MAUTIC_CLIENT_SECRET || "").trim(),
    username: (env.MAUTIC_USERNAME || "").trim(),
    password: (env.MAUTIC_PASSWORD || "").trim(),
    forceMock: (env.MAUTIC_PREVIEW_MOCK || "").trim().toLowerCase() === "true",
  };
}

export function isPreviewMockMode(cfg: MauticConfig): boolean {
  if (cfg.forceMock || !cfg.baseUrl) return true;
  const hasOAuth = Boolean(cfg.clientId && cfg.clientSecret);
  const hasBasic = Boolean(cfg.username && cfg.password);
  return !hasOAuth && !hasBasic;
}

export function mapUserToMauticContactPayload(user: SyncUserInput) {
  const cleanName = (user.fullName || "").trim();
  const parts = cleanName ? cleanName.split(/\s+/) : [];
  const firstname = parts[0] || "";
  const lastname = parts.slice(1).join(" ");
  const tags = ["sentinel-user"];
  if (user.newsletterSubscribed) {
    tags.push("newsletter-opt-in");
  }
  if (user.subscriptionTier) {
    tags.push(`tier-${user.subscriptionTier.toLowerCase()}`);
  }
  return {
    email: user.email.trim().toLowerCase(),
    firstname,
    lastname,
    company: (user.company || "").trim(),
    tags,
  };
}

export async function verifyControlPlaneSession(request: Request): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ") || authHeader.length <= 7) {
    return { ok: false, status: 401, message: "Missing root operator bearer token." };
  }

  const rawBase = request.headers.get("x-sentinel-api-base") || DEFAULT_API_BASE_URL;
  const apiBase = rawBase.trim().replace(/\/+$/, "");

  try {
    const res = await fetch(`${apiBase}/api/superadmin/auth/verify`, {
      method: "GET",
      headers: { Authorization: authHeader },
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 401, message: "Root operator session expired or unauthorized." };
    }
    if (!res.ok) {
      return { ok: false, status: 502, message: `Gateway verification failed (HTTP ${res.status}).` };
    }
    const json = (await res.json()) as { success?: boolean };
    if (!json.success) {
      return { ok: false, status: 401, message: "Invalid root operator session." };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      message: `Unable to verify session with gateway: ${err instanceof Error ? err.message : "Network error"}`,
    };
  }
}

export function buildBasicAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

async function resolveMauticAuthHeader(cfg: MauticConfig): Promise<string> {
  if (cfg.clientId && cfg.clientSecret) {
    if (cachedOAuthToken && cachedOAuthToken.expiresAtMs > Date.now() + 15_000) {
      return `Bearer ${cachedOAuthToken.accessToken}`;
    }
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    });
    const tokenRes = await fetch(`${cfg.baseUrl}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      cache: "no-store",
    });
    if (!tokenRes.ok) {
      throw new Error(`Mautic OAuth2 token request failed (HTTP ${tokenRes.status}).`);
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) {
      throw new Error("Mautic OAuth2 response missing access_token.");
    }
    const ttlMs = Math.max(60, Number(tokenJson.expires_in || 3600)) * 1000;
    cachedOAuthToken = {
      accessToken: tokenJson.access_token,
      expiresAtMs: Date.now() + ttlMs,
    };
    return `Bearer ${cachedOAuthToken.accessToken}`;
  }

  return buildBasicAuthHeader(cfg.username, cfg.password);
}

async function mauticFetch<T>(cfg: MauticConfig, path: string, init: RequestInit = {}): Promise<T> {
  const authHeader = await resolveMauticAuthHeader(cfg);
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Mautic API ${path} failed (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ""}`);
  }
  return (await res.json()) as T;
}

function asRecordList<T>(collection: Record<string, T> | T[] | undefined | null): T[] {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  return Object.values(collection);
}

export async function getMauticOverview(relayContext?: RelayDispatchContext): Promise<MauticOverviewPayload> {
  const cfg = readMauticConfig();

  if (isPreviewMockMode(cfg)) {
    const emailsSent = mockStore.emails.reduce((acc, e) => acc + e.sentCount, 0);
    const emailsRead = mockStore.emails.reduce((acc, e) => acc + e.readCount, 0);
    return {
      mode: "PREVIEW_MOCK",
      adminUrl: cfg.baseUrl || null,
      statusMessage: cfg.baseUrl
        ? "MAUTIC_PREVIEW_MOCK is active or credentials are missing; using Vercel Preview Mock store."
        : "MAUTIC_BASE_URL is not configured; running in Vercel Preview Mock mode.",
      totals: {
        contacts: mockStore.contacts.length,
        segments: mockStore.segments.length,
        campaigns: mockStore.campaigns.length,
        emails: mockStore.emails.length,
        emailsSent,
        emailsRead,
      },
      contacts: [...mockStore.contacts],
      segments: [...mockStore.segments],
      campaigns: [...mockStore.campaigns],
      emails: [...mockStore.emails],
    };
  }

  try {
    const [contactsRes, segmentsRes, campaignsRes, emailsRes] = await Promise.all([
      mauticFetch<{ total?: number; contacts?: Record<string, any> | any[] }>(
        cfg,
        "/api/contacts?limit=25&orderBy=id&orderByDir=desc"
      ),
      mauticFetch<{ total?: number; lists?: Record<string, any> | any[] }>(cfg, "/api/segments?limit=25"),
      mauticFetch<{ total?: number; campaigns?: Record<string, any> | any[] }>(cfg, "/api/campaigns?limit=25"),
      mauticFetch<{ total?: number; emails?: Record<string, any> | any[] }>(cfg, "/api/emails?limit=25"),
    ]);

    const contacts: MauticContactItem[] = asRecordList(contactsRes.contacts).map((c) => {
      const all = c?.fields?.all || {};
      const tags = Array.isArray(c?.tags)
        ? c.tags.map((t: any) => (typeof t === "string" ? t : t?.tag)).filter(Boolean)
        : [];
      return {
        id: Number(c.id),
        email: String(all.email || c.email || ""),
        firstName: String(all.firstname || ""),
        lastName: String(all.lastname || ""),
        company: String(all.company || ""),
        points: Number(c.points || 0),
        tags,
        dateAdded: c.dateAdded || null,
      };
    });

    const segments: MauticSegmentItem[] = asRecordList(segmentsRes.lists).map((s) => ({
      id: Number(s.id),
      name: String(s.name || ""),
      alias: String(s.alias || ""),
      isPublished: Boolean(s.isPublished),
    }));

    const campaigns: MauticCampaignItem[] = asRecordList(campaignsRes.campaigns).map((cp) => ({
      id: Number(cp.id),
      name: String(cp.name || ""),
      isPublished: Boolean(cp.isPublished),
      dateAdded: cp.dateAdded || null,
    }));

    const relayMetrics: Record<string, { sentCount?: number; readCount?: number }> = {};
    if (relayContext && relayContext.authHeader && relayContext.apiBase) {
      try {
        const mRes = await fetch(`${relayContext.apiBase}/api/superadmin/mautic/metrics`, {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: relayContext.authHeader },
        });
        if (mRes.ok) {
          const mJson = (await mRes.json()) as {
            success?: boolean;
            data?: Record<string, { sentCount?: number; readCount?: number }>;
          };
          if (mJson.success && mJson.data) {
            Object.assign(relayMetrics, mJson.data);
          }
        }
      } catch {
        // Non-fatal: still display native Mautic overview when backend metrics endpoint is unavailable
      }
    }

    const emails: MauticEmailItem[] = asRecordList(emailsRes.emails).map((em) => {
      const id = Number(em.id);
      const extra = relayMetrics[String(id)] || {};
      return {
        id,
        name: String(em.name || ""),
        subject: String(em.subject || ""),
        emailType: String(em.emailType || "template"),
        isPublished: Boolean(em.isPublished),
        sentCount: Number(em.sentCount || 0) + Number(extra.sentCount || 0),
        readCount: Number(em.readCount || 0) + Number(extra.readCount || 0),
      };
    });

    const emailsSent = emails.reduce((acc, e) => acc + e.sentCount, 0);
    const emailsRead = emails.reduce((acc, e) => acc + e.readCount, 0);

    return {
      mode: "CONNECTED",
      adminUrl: cfg.baseUrl,
      statusMessage: `Connected to Mautic REST API at ${cfg.baseUrl}.`,
      totals: {
        contacts: Number(contactsRes.total ?? contacts.length),
        segments: Number(segmentsRes.total ?? segments.length),
        campaigns: Number(campaignsRes.total ?? campaigns.length),
        emails: Number(emailsRes.total ?? emails.length),
        emailsSent,
        emailsRead,
      },
      contacts,
      segments,
      campaigns,
      emails,
    };
  } catch (err) {
    return {
      mode: "ERROR",
      adminUrl: cfg.baseUrl || null,
      statusMessage: err instanceof Error ? err.message : "Failed to reach Mautic API.",
      totals: { contacts: 0, segments: 0, campaigns: 0, emails: 0, emailsSent: 0, emailsRead: 0 },
      contacts: [],
      segments: [],
      campaigns: [],
      emails: [],
    };
  }
}

export async function syncContactsToMautic(
  users: SyncUserInput[],
  segmentId?: number
): Promise<{ mode: MauticConnectionMode; syncedCount: number; contactIds: number[]; segmentAssigned: boolean }> {
  const validUsers = users.filter((u) => u.email && u.email.includes("@"));
  const cfg = readMauticConfig();

  if (isPreviewMockMode(cfg)) {
    const contactIds: number[] = [];
    for (const u of validUsers) {
      const mapped = mapUserToMauticContactPayload(u);
      const existing = mockStore.contacts.find((c) => c.email.toLowerCase() === mapped.email);
      if (existing) {
        existing.firstName = mapped.firstname || existing.firstName;
        existing.lastName = mapped.lastname || existing.lastName;
        existing.company = mapped.company || existing.company;
        existing.tags = Array.from(new Set([...existing.tags, ...mapped.tags]));
        contactIds.push(existing.id);
      } else {
        const id = mockStore.nextContactId++;
        mockStore.contacts.unshift({
          id,
          email: mapped.email,
          firstName: mapped.firstname,
          lastName: mapped.lastname,
          company: mapped.company,
          points: 10,
          tags: mapped.tags,
          dateAdded: new Date().toISOString(),
        });
        contactIds.push(id);
      }
    }
    return {
      mode: "PREVIEW_MOCK",
      syncedCount: contactIds.length,
      contactIds,
      segmentAssigned: Boolean(segmentId),
    };
  }

  const payload = validUsers.map(mapUserToMauticContactPayload);
  const batchRes = await mauticFetch<{ contacts?: Array<{ id?: number }> }>(cfg, "/api/contacts/batch/new", {
    method: "POST",
    body: JSON.stringify(payload),
  });

  const contactIds = (batchRes.contacts || [])
    .map((c) => Number(c?.id))
    .filter((id) => Number.isFinite(id) && id > 0);

  let segmentAssigned = false;
  if (segmentId && contactIds.length > 0) {
    try {
      await mauticFetch(cfg, `/api/segments/${segmentId}/contacts/add`, {
        method: "POST",
        body: JSON.stringify({ ids: contactIds }),
      });
      segmentAssigned = true;
    } catch {
      for (const cid of contactIds) {
        await mauticFetch(cfg, `/api/segments/${segmentId}/contact/${cid}/add`, { method: "POST" });
      }
      segmentAssigned = true;
    }
  }

  return {
    mode: "CONNECTED",
    syncedCount: contactIds.length,
    contactIds,
    segmentAssigned,
  };
}

export async function dispatchMauticEmail(
  emailId: number,
  mode: "segment" | "contact" | "contacts",
  contactId?: number,
  contactIds?: number[],
  relayContext?: RelayDispatchContext
): Promise<{ mode: MauticConnectionMode; sentCount: number; message: string }> {
  const cfg = readMauticConfig();

  if (isPreviewMockMode(cfg)) {
    const target = mockStore.emails.find((e) => e.id === emailId);
    const increment =
      mode === "contact"
        ? 1
        : mode === "contacts"
        ? Math.max(1, (contactIds || []).length)
        : Math.max(1, mockStore.contacts.length);
    if (target) {
      target.sentCount += increment;
    }
    return {
      mode: "PREVIEW_MOCK",
      sentCount: increment,
      message: `Preview Mock dispatched email #${emailId} (${increment} recipient(s)).`,
    };
  }

  if (relayContext && relayContext.authHeader) {
    const emailRes = await mauticFetch<{
      email?: {
        id?: number;
        name?: string;
        subject?: string;
        customHtml?: string;
        plainText?: string;
        fromName?: string;
        lists?: Array<{ id?: number; alias?: string; name?: string }>;
      };
    }>(cfg, `/api/emails/${emailId}`);

    const emailObj = emailRes.email;
    if (!emailObj) {
      throw new Error(`Mautic email #${emailId} not found.`);
    }

    const subject = (emailObj.subject || emailObj.name || `Sentinel Security Update #${emailId}`).trim();
    const rawHtml = (emailObj.customHtml || "").trim();
    const plain = (emailObj.plainText || subject).trim();
    const html = rawHtml || `<html><body><p>${plain.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p></body></html>`;
    const senderName = (emailObj.fromName || "Sentinel Security").trim();

    const recipientMap = new Map<string, number>();
    const collectContact = (c: any) => {
      const cid = Number(c?.id);
      const addr = String(c?.fields?.all?.email || c?.email || "").trim().toLowerCase();
      if (addr && addr.includes("@") && Number.isFinite(cid) && cid > 0 && !recipientMap.has(addr)) {
        recipientMap.set(addr, cid);
      }
    };

    if (mode === "contact") {
      if (!contactId) {
        throw new Error("contactId is required when mode is 'contact'.");
      }
      const cRes = await mauticFetch<{ contact?: any }>(cfg, `/api/contacts/${contactId}`);
      collectContact(cRes.contact);
    } else if (mode === "contacts") {
      const targetIds = new Set((contactIds || []).filter((id) => Number.isFinite(id) && id > 0));
      if (targetIds.size === 0) {
        throw new Error("At least one synced Mautic contactId is required.");
      }
      const listRes = await mauticFetch<{ contacts?: Record<string, any> | any[] }>(
        cfg,
        "/api/contacts?limit=100&orderBy=id&orderByDir=desc"
      );
      for (const c of asRecordList(listRes.contacts)) {
        if (targetIds.has(Number(c?.id))) {
          collectContact(c);
        }
      }
    } else {
      const lists = Array.isArray(emailObj.lists) ? emailObj.lists : [];
      for (const seg of lists) {
        const alias = String(seg?.alias || "").trim();
        if (!alias) continue;
        const segContacts = await mauticFetch<{ contacts?: Record<string, any> | any[] }>(
          cfg,
          `/api/contacts?search=${encodeURIComponent(`segment:${alias}`)}&limit=100`
        );
        asRecordList(segContacts.contacts).forEach(collectContact);
      }
      if (recipientMap.size === 0) {
        const allContacts = await mauticFetch<{ contacts?: Record<string, any> | any[] }>(
          cfg,
          "/api/contacts?limit=100&orderBy=id&orderByDir=desc"
        );
        asRecordList(allContacts.contacts).forEach(collectContact);
      }
    }

    if (recipientMap.size === 0) {
      throw new Error("No synced Mautic contacts found to email. Sync users first.");
    }

    const nativeEmails = new Set(
      (process.env.MAUTIC_NATIVE_EMAILS || "ractenopen@gmail.com")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    const nativeEntries: Array<{ email: string; id: number }> = [];
    const relayEntries: Array<{ email: string; id: number }> = [];
    for (const [addr, cid] of recipientMap.entries()) {
      if (nativeEmails.has(addr)) {
        nativeEntries.push({ email: addr, id: cid });
      } else {
        relayEntries.push({ email: addr, id: cid });
      }
    }

    let nativeSent = 0;
    const rewardedIds: number[] = [];
    for (const entry of nativeEntries) {
      try {
        await mauticFetch(cfg, `/api/emails/${emailId}/contact/${entry.id}/send`, { method: "POST" });
        nativeSent++;
        rewardedIds.push(entry.id);
      } catch {
        relayEntries.push(entry);
      }
    }

    let relaySent = 0;
    if (relayEntries.length > 0) {
      const relayRes = await fetch(`${relayContext.apiBase}/api/superadmin/mautic/relay-send`, {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: relayContext.authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          emailId,
          subject,
          html,
          senderName,
          recipients: relayEntries.map((r) => r.email),
        }),
      });
      const relayJson = (await relayRes.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        data?: { sentCount?: number; sentEmails?: string[] };
      };
      if (!relayRes.ok || !relayJson.success) {
        if (nativeSent === 0) {
          throw new Error(relayJson.message || `Relay dispatch failed (HTTP ${relayRes.status}).`);
        }
      } else {
        relaySent = Number(relayJson.data?.sentCount ?? relayEntries.length);
        const deliveredSet = new Set((relayJson.data?.sentEmails || []).map((e) => e.toLowerCase()));
        for (const entry of relayEntries) {
          if (deliveredSet.size === 0 || deliveredSet.has(entry.email)) {
            rewardedIds.push(entry.id);
          }
        }
      }
    }

    await Promise.all(
      rewardedIds.map((cid) =>
        mauticFetch(cfg, `/api/contacts/${cid}/points/plus/10`, {
          method: "POST",
          body: JSON.stringify({ eventName: `Mautic Email #${emailId}`, actionName: "Sentinel Dispatch" }),
        }).catch(() => null)
      )
    );

    const totalSent = nativeSent + relaySent;
    return {
      mode: "CONNECTED",
      sentCount: totalSent,
      message: `Dispatched Mautic email #${emailId}: ${nativeSent} native Mautic + ${relaySent} via relay.sh (${totalSent} total, +10 pts each).`,
    };
  }

  if (mode === "contact") {
    if (!contactId) {
      throw new Error("contactId is required when mode is 'contact'.");
    }
    await mauticFetch(cfg, `/api/emails/${emailId}/contact/${contactId}/send`, { method: "POST" });
    return {
      mode: "CONNECTED",
      sentCount: 1,
      message: `Sent Mautic email #${emailId} to contact #${contactId}.`,
    };
  }

  if (mode === "contacts") {
    const uniqueIds = Array.from(new Set((contactIds || []).filter((id) => Number.isFinite(id) && id > 0)));
    if (uniqueIds.length === 0) {
      throw new Error("At least one synced Mautic contactId is required to send a template email.");
    }
    let sentCount = 0;
    for (const cid of uniqueIds) {
      await mauticFetch(cfg, `/api/emails/${emailId}/contact/${cid}/send`, { method: "POST" });
      sentCount++;
    }
    return {
      mode: "CONNECTED",
      sentCount,
      message: `Sent Mautic template email #${emailId} to ${sentCount} synced contact(s).`,
    };
  }

  const res = await mauticFetch<{ sentCount?: number; failed?: number }>(cfg, `/api/emails/${emailId}/send`, {
    method: "POST",
  });
  const sentCount = Number(res.sentCount ?? 0);
  return {
    mode: "CONNECTED",
    sentCount,
    message: `Triggered Mautic segment email #${emailId} (${sentCount} sent).`,
  };
}

export async function toggleMauticPublish(
  targetType: "campaign" | "email" | "all_campaigns",
  isPublished: boolean,
  id?: number
): Promise<{ mode: MauticConnectionMode; updatedCount: number; isPublished: boolean; message: string }> {
  const cfg = readMauticConfig();

  if (isPreviewMockMode(cfg)) {
    if (targetType === "campaign" && id) {
      const target = mockStore.campaigns.find((c) => c.id === id);
      if (target) target.isPublished = isPublished;
      return {
        mode: "PREVIEW_MOCK",
        updatedCount: target ? 1 : 0,
        isPublished,
        message: `Preview Mock ${isPublished ? "enabled" : "disabled"} campaign #${id}.`,
      };
    }
    if (targetType === "email" && id) {
      const target = mockStore.emails.find((e) => e.id === id);
      if (target) target.isPublished = isPublished;
      return {
        mode: "PREVIEW_MOCK",
        updatedCount: target ? 1 : 0,
        isPublished,
        message: `Preview Mock ${isPublished ? "enabled" : "disabled"} email #${id}.`,
      };
    }
    mockStore.campaigns.forEach((c) => {
      c.isPublished = isPublished;
    });
    return {
      mode: "PREVIEW_MOCK",
      updatedCount: mockStore.campaigns.length,
      isPublished,
      message: `Preview Mock ${isPublished ? "enabled" : "disabled"} ${mockStore.campaigns.length} campaign(s).`,
    };
  }

  if (targetType === "campaign") {
    if (!id || id <= 0) throw new Error("Valid campaign id is required.");
    await mauticFetch(cfg, `/api/campaigns/${id}/edit`, {
      method: "PATCH",
      body: JSON.stringify({ isPublished }),
    });
    return {
      mode: "CONNECTED",
      updatedCount: 1,
      isPublished,
      message: `Mautic campaign #${id} ${isPublished ? "enabled (published)" : "disabled (paused)"}.`,
    };
  }

  if (targetType === "email") {
    if (!id || id <= 0) throw new Error("Valid email id is required.");
    await mauticFetch(cfg, `/api/emails/${id}/edit`, {
      method: "PATCH",
      body: JSON.stringify({ isPublished }),
    });
    return {
      mode: "CONNECTED",
      updatedCount: 1,
      isPublished,
      message: `Mautic email #${id} ${isPublished ? "enabled (published)" : "disabled (paused)"}.`,
    };
  }

  const campaignsRes = await mauticFetch<{ campaigns?: Record<string, any> | any[] }>(cfg, "/api/campaigns?limit=50");
  const campaigns = asRecordList(campaignsRes.campaigns);
  let updatedCount = 0;
  for (const cp of campaigns) {
    const cid = Number(cp?.id);
    if (!Number.isFinite(cid) || cid <= 0) continue;
    await mauticFetch(cfg, `/api/campaigns/${cid}/edit`, {
      method: "PATCH",
      body: JSON.stringify({ isPublished }),
    });
    updatedCount++;
  }
  return {
    mode: "CONNECTED",
    updatedCount,
    isPublished,
    message: `${isPublished ? "Enabled" : "Disabled"} ${updatedCount} Mautic campaign(s).`,
  };
}

export async function enrollContactsInMauticCampaign(
  campaignId: number,
  contactIds: number[]
): Promise<{ mode: MauticConnectionMode; enrolledCount: number; message: string }> {
  const uniqueIds = Array.from(new Set(contactIds.filter((id) => Number.isFinite(id) && id > 0)));
  const cfg = readMauticConfig();

  if (isPreviewMockMode(cfg)) {
    return {
      mode: "PREVIEW_MOCK",
      enrolledCount: uniqueIds.length,
      message: `Preview Mock enrolled ${uniqueIds.length} contact(s) into campaign #${campaignId}.`,
    };
  }

  let enrolledCount = 0;
  for (const cid of uniqueIds) {
    await mauticFetch(cfg, `/api/campaigns/${campaignId}/contact/${cid}/add`, { method: "POST" });
    enrolledCount++;
  }

  return {
    mode: "CONNECTED",
    enrolledCount,
    message: `Enrolled ${enrolledCount} contact(s) into Mautic campaign #${campaignId}.`,
  };
}
