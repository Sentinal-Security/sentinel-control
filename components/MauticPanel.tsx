"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  EmailDiagnosticsRecord,
  GlobalUserRecord,
  MauticProxyEmail,
  MauticProxyOverview,
  RootSession,
  fetchMauticProxyOverview,
  sendMauticProxyEmail,
  syncUsersToMauticProxy,
  toggleMauticProxyPublish,
  triggerMauticProxyCampaign,
} from "@/lib/api";

interface MauticPanelProps {
  session: RootSession;
  users: GlobalUserRecord[];
  emailDiagnostics?: EmailDiagnosticsRecord;
  mauticEnabled?: boolean;
  mauticSaving?: boolean;
  onToggleMasterEnabled?: (nextEnabled: boolean) => Promise<void>;
  onUnauthorized: () => void;
  onBanner: (banner: { type: "ok" | "err"; text: string }) => void;
}

export default function MauticPanel({
  session,
  users,
  emailDiagnostics,
  mauticEnabled = true,
  mauticSaving = false,
  onToggleMasterEnabled,
  onUnauthorized,
  onBanner,
}: MauticPanelProps) {
  const [overview, setOverview] = useState<MauticProxyOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [optInOnly, setOptInOnly] = useState(true);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string>("");
  const [contactSearch, setContactSearch] = useState("");
  const [showAdminIframe, setShowAdminIframe] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    const res = await fetchMauticProxyOverview(session, onUnauthorized);
    setLoading(false);
    if (res.data) {
      setOverview(res.data);
      if (!selectedSegmentId && res.data.segments.length > 0) {
        setSelectedSegmentId(String(res.data.segments[0].id));
      }
    } else if (!res.success) {
      onBanner({ type: "err", text: res.message || "Failed to load Mautic overview." });
    }
  }, [session, onUnauthorized, onBanner, selectedSegmentId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const usersToSync = useMemo(() => {
    return optInOnly ? users.filter((u) => Boolean(u.newsletterSubscribed)) : users;
  }, [users, optInOnly]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!overview) return [];
    if (!q) return overview.contacts;
    return overview.contacts.filter((c) => {
      return (
        c.email.toLowerCase().includes(q) ||
        `${c.firstName} ${c.lastName}`.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [overview, contactSearch]);

  const contactTrend = useMemo(() => {
    const days: Array<{ label: string; isoDay: string; count: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000);
      const isoDay = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      days.push({ label, isoDay, count: 0 });
    }
    if (overview) {
      for (const c of overview.contacts) {
        if (!c.dateAdded) continue;
        const day = c.dateAdded.slice(0, 10);
        const match = days.find((d) => d.isoDay === day);
        if (match) match.count += 1;
      }
      if (overview.mode === "PREVIEW_MOCK") {
        const baseline = [2, 4, 3, 6, 5, 8, 4];
        days.forEach((d, idx) => {
          d.count += baseline[idx] || 0;
        });
      }
    }
    const maxCount = Math.max(1, ...days.map((d) => d.count));
    return { days, maxCount };
  }, [overview]);

  const emailAnalytics = useMemo(() => {
    const sent = overview?.totals.emailsSent ?? 0;
    const read = overview?.totals.emailsRead ?? 0;
    const openRate = sent > 0 ? Math.min(100, Math.round((read / sent) * 100)) : 0;
    const maxEmailSent = Math.max(1, ...(overview?.emails.map((e) => e.sentCount) || [1]));
    return { sent, read, openRate, maxEmailSent };
  }, [overview]);

  const topPointsContacts = useMemo(() => {
    if (!overview) return [];
    const sorted = [...overview.contacts].sort((a, b) => b.points - a.points).slice(0, 5);
    const maxPts = Math.max(1, ...sorted.map((c) => c.points));
    return sorted.map((c) => ({ ...c, pct: Math.round((c.points / maxPts) * 100) }));
  }, [overview]);

  const handleSyncContacts = async () => {
    if (usersToSync.length === 0) {
      onBanner({
        type: "err",
        text: optInOnly
          ? "No users with newsletter opt-in found. Uncheck 'Newsletter Opt-Ins Only' to sync all users."
          : "No Sentinel users available to sync.",
      });
      return;
    }

    setBusyAction("sync");
    const segId = selectedSegmentId ? Number(selectedSegmentId) : undefined;
    const res = await syncUsersToMauticProxy(
      session,
      usersToSync.map((u) => ({
        email: u.email,
        fullName: u.fullName,
        company: u.company,
        subscriptionTier: u.subscriptionTier,
        newsletterSubscribed: Boolean(u.newsletterSubscribed),
      })),
      segId,
      onUnauthorized
    );
    setBusyAction(null);

    if (res.success && res.data) {
      onBanner({
        type: "ok",
        text: `Synced ${res.data.syncedCount} Sentinel user(s) to Mautic (${res.data.mode}).`,
      });
      await loadOverview();
    } else {
      onBanner({ type: "err", text: res.message || "Failed to sync users to Mautic." });
    }
  };

  const handleSendEmail = async (em: MauticProxyEmail) => {
    if (!em.isPublished) {
      onBanner({ type: "err", text: `Enable "${em.name}" before sending.` });
      return;
    }
    const isTemplate = em.emailType === "template";
    const contactIds = (overview?.contacts || []).map((c) => c.id);
    if (isTemplate && contactIds.length === 0) {
      onBanner({ type: "err", text: "Sync at least one contact before sending a template email." });
      return;
    }

    setBusyAction(`email-${em.id}`);
    const res = await sendMauticProxyEmail(
      session,
      isTemplate
        ? { emailId: em.id, mode: "contacts", contactIds }
        : { emailId: em.id, mode: "segment" },
      onUnauthorized
    );
    setBusyAction(null);

    if (res.success && res.data) {
      onBanner({ type: "ok", text: res.data.message });
      await loadOverview();
    } else {
      onBanner({ type: "err", text: res.message || "Failed to send Mautic email." });
    }
  };

  const handleTogglePublish = async (
    targetType: "campaign" | "email",
    id: number,
    currentlyPublished: boolean
  ) => {
    const nextPublished = !currentlyPublished;
    setBusyAction(`toggle-${targetType}-${id}`);
    const res = await toggleMauticProxyPublish(
      session,
      { targetType, id, isPublished: nextPublished },
      onUnauthorized
    );
    setBusyAction(null);

    if (res.success && res.data) {
      onBanner({ type: "ok", text: res.data.message });
      await loadOverview();
    } else {
      onBanner({ type: "err", text: res.message || `Failed to update ${targetType} status.` });
    }
  };

  const handleTriggerCampaign = async (campaignId: number) => {
    const contactIds = (overview?.contacts || []).map((c) => c.id);
    if (contactIds.length === 0) {
      onBanner({ type: "err", text: "Sync at least one contact before enrolling into a campaign." });
      return;
    }

    setBusyAction(`campaign-${campaignId}`);
    const res = await triggerMauticProxyCampaign(
      session,
      { campaignId, contactIds },
      onUnauthorized
    );
    setBusyAction(null);

    if (res.success && res.data) {
      onBanner({ type: "ok", text: res.data.message });
      await loadOverview();
    } else {
      onBanner({ type: "err", text: res.message || "Failed to trigger Mautic campaign." });
    }
  };

  const modeBadgeClass =
    overview?.mode === "CONNECTED"
      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
      : overview?.mode === "PREVIEW_MOCK"
      ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
      : "bg-rose-500/10 border-rose-500/30 text-rose-300";

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-white">Mautic Marketing Automation</h2>
            <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${modeBadgeClass}`}>
              {overview?.mode || (loading ? "LOADING" : "UNKNOWN")}
            </span>
            {emailDiagnostics && (
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                  emailDiagnostics.smtpDown
                    ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                    : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                }`}
              >
                {emailDiagnostics.smtpDown
                  ? "SMTP DOWN (RUN email-relay)"
                  : emailDiagnostics.smtpStatus || "SMTP ONLINE"}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            {overview?.statusMessage || "Connecting to /api/mautic/overview..."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onToggleMasterEnabled && (
            <button
              type="button"
              disabled={mauticSaving || busyAction !== null}
              onClick={async () => {
                await onToggleMasterEnabled(!mauticEnabled);
                await loadOverview();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                mauticEnabled
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
                  : "bg-zinc-900 border-zinc-700 text-zinc-300 hover:text-white"
              }`}
            >
              {mauticEnabled ? "Mautic ON (Disable)" : "Mautic OFF (Enable)"}
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-lg bg-[#18181b] hover:bg-zinc-800 border border-[#27272a] text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>

          {overview?.adminUrl && (
            <>
              <a
                href={overview.adminUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-xs font-semibold text-cyan-300"
              >
                Open Mautic Admin
              </a>
              <button
                type="button"
                onClick={() => setShowAdminIframe((prev) => !prev)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {showAdminIframe ? "Hide Embedded Admin" : "Embed Admin View"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Optional Embedded Mautic Admin Iframe */}
      {showAdminIframe && overview?.adminUrl && (
        <div className="rounded-xl bg-[#121215] border border-[#27272a] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#27272a] flex items-center justify-between text-xs text-zinc-400 font-mono">
            <span>Embedded Mautic Admin ({overview.adminUrl})</span>
            <span>If blank, the Mautic host blocks X-Frame-Options; use Open Mautic Admin above.</span>
          </div>
          <iframe
            src={overview.adminUrl}
            title="Mautic Admin Dashboard"
            className="w-full h-[540px] bg-white"
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
          />
        </div>
      )}

      {/* KPI Strip */}
      {overview && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="p-4 rounded-xl bg-[#121215] border border-[#27272a]">
            <div className="text-[11px] font-mono text-zinc-400">MAUTIC CONTACTS</div>
            <div className="text-2xl font-bold text-white mt-1">{overview.totals.contacts}</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121215] border border-[#27272a]">
            <div className="text-[11px] font-mono text-zinc-400">SEGMENTS</div>
            <div className="text-2xl font-bold text-white mt-1">{overview.totals.segments}</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121215] border border-[#27272a]">
            <div className="text-[11px] font-mono text-zinc-400">CAMPAIGNS</div>
            <div className="text-2xl font-bold text-white mt-1">{overview.totals.campaigns}</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121215] border border-[#27272a]">
            <div className="text-[11px] font-mono text-zinc-400">EMAILS SENT</div>
            <div className="text-2xl font-bold text-cyan-400 mt-1">{overview.totals.emailsSent}</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121215] border border-[#27272a]">
            <div className="text-[11px] font-mono text-zinc-400">EMAILS READ</div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">{overview.totals.emailsRead}</div>
          </div>
        </div>
      )}

      {/* Mautic Dashboard Graphs */}
      {overview && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Chart 1: Contacts Created (7-Day Area/Line Chart) */}
          <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Contacts Created</h3>
                <p className="text-[11px] text-zinc-400">7-day contact acquisition trend</p>
              </div>
              <span className="text-xs font-mono text-cyan-400">
                {contactTrend.days.reduce((s, d) => s + d.count, 0)} total
              </span>
            </div>

            {(() => {
              const w = 320;
              const h = 130;
              const padX = 14;
              const padY = 14;
              const innerW = w - padX * 2;
              const innerH = h - padY * 2;
              const pts = contactTrend.days.map((d, idx) => {
                const x = padX + (idx / Math.max(1, contactTrend.days.length - 1)) * innerW;
                const y = padY + innerH - (d.count / contactTrend.maxCount) * innerH;
                return { x, y, ...d };
              });
              const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
              const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(h - padY).toFixed(1)} L${pts[0].x.toFixed(1)},${(h - padY).toFixed(1)} Z`;

              return (
                <div>
                  <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
                    <defs>
                      <linearGradient id="mauticContactsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.35" />
                        <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {[0.25, 0.5, 0.75, 1].map((g) => {
                      const gy = padY + innerH * (1 - g);
                      return (
                        <line
                          key={g}
                          x1={padX}
                          y1={gy}
                          x2={w - padX}
                          y2={gy}
                          stroke="#27272a"
                          strokeDasharray="3 3"
                        />
                      );
                    })}
                    <path d={areaPath} fill="url(#mauticContactsGrad)" />
                    <path d={linePath} fill="none" stroke="#22d3ee" strokeWidth="2.5" strokeLinejoin="round" />
                    {pts.map((p) => (
                      <g key={p.isoDay}>
                        <circle cx={p.x} cy={p.y} r="3.5" fill="#09090b" stroke="#22d3ee" strokeWidth="2" />
                        <title>{`${p.label}: ${p.count} contact(s)`}</title>
                      </g>
                    ))}
                  </svg>
                  <div className="flex justify-between text-[10px] font-mono text-zinc-500 px-1 mt-1">
                    {contactTrend.days.map((d) => (
                      <span key={d.isoDay}>{d.label.split(" ")[1]}</span>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Chart 2: Email Delivery & Open Rate */}
          <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Email Engagement</h3>
                <p className="text-[11px] text-zinc-400">Sent vs. Read across templates</p>
              </div>
              <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-mono text-emerald-300">
                {emailAnalytics.openRate}% Open Rate
              </span>
            </div>

            <div className="flex items-center gap-4">
              {(() => {
                const r = 28;
                const circ = 2 * Math.PI * r;
                const dash = (emailAnalytics.openRate / 100) * circ;
                return (
                  <svg viewBox="0 0 72 72" className="w-20 h-20 shrink-0">
                    <circle cx="36" cy="36" r={r} fill="none" stroke="#27272a" strokeWidth="7" />
                    <circle
                      cx="36"
                      cy="36"
                      r={r}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="7"
                      strokeDasharray={`${dash} ${circ}`}
                      strokeLinecap="round"
                      transform="rotate(-90 36 36)"
                    />
                    <text
                      x="36"
                      y="40"
                      textAnchor="middle"
                      className="fill-white text-[13px] font-bold font-mono"
                    >
                      {emailAnalytics.openRate}%
                    </text>
                  </svg>
                );
              })()}

              <div className="flex-1 space-y-2.5 min-w-0">
                {overview.emails.slice(0, 3).map((em) => {
                  const sentPct = Math.round((em.sentCount / emailAnalytics.maxEmailSent) * 100);
                  const readPct = Math.round((em.readCount / emailAnalytics.maxEmailSent) * 100);
                  return (
                    <div key={em.id} className="space-y-1">
                      <div className="flex justify-between text-[11px] text-zinc-300 truncate">
                        <span className="truncate">{em.name}</span>
                        <span className="font-mono text-zinc-400 shrink-0 ml-2">
                          {em.readCount}/{em.sentCount}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#18181b] overflow-hidden relative">
                        <div
                          className="h-full bg-cyan-500/40 rounded-full"
                          style={{ width: `${sentPct}%` }}
                        />
                        <div
                          className="h-full bg-emerald-400 rounded-full absolute top-0 left-0"
                          style={{ width: `${readPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center gap-4 text-[10px] font-mono text-zinc-500 pt-1">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-cyan-500/60" /> Sent ({emailAnalytics.sent})
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Read ({emailAnalytics.read})
              </span>
            </div>
          </div>

          {/* Chart 3: Top Contact Engagement Points */}
          <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Lead Engagement Points</h3>
                <p className="text-[11px] text-zinc-400">Top contacts by Mautic score</p>
              </div>
              <span className="text-xs font-mono text-zinc-400">Top {topPointsContacts.length}</span>
            </div>

            <div className="space-y-2.5">
              {topPointsContacts.length === 0 ? (
                <p className="text-xs text-zinc-500">No contact engagement data yet.</p>
              ) : (
                topPointsContacts.map((c) => (
                  <div key={c.id} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-200 truncate">{c.email}</span>
                      <span className="font-mono text-cyan-400 shrink-0 ml-2">{c.points} pts</span>
                    </div>
                    <div className="h-2 rounded-full bg-[#18181b] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 rounded-full"
                        style={{ width: `${c.pct}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Contact & Segment Sync Bar */}
      <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Sync Sentinel Users to Mautic Contacts</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Ready to sync {usersToSync.length} user(s) from Sentinel Global Users.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={optInOnly}
                onChange={(e) => setOptInOnly(e.target.checked)}
                className="rounded border-zinc-600 bg-zinc-900"
              />
              <span>Newsletter Opt-Ins Only</span>
            </label>

            {overview && overview.segments.length > 0 && (
              <select
                value={selectedSegmentId}
                onChange={(e) => setSelectedSegmentId(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#27272a] text-xs text-zinc-200"
              >
                <option value="">No Segment Assignment</option>
                {overview.segments.map((seg) => (
                  <option key={seg.id} value={seg.id}>
                    Segment: {seg.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={busyAction === "sync"}
              onClick={handleSyncContacts}
              className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {busyAction === "sync" ? "Syncing..." : `Sync ${usersToSync.length} User(s)`}
            </button>
          </div>
        </div>
      </div>

      {/* Emails & Campaigns Grid */}
      {overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Mautic Emails */}
          <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-3">
            <h3 className="text-sm font-bold text-white">Mautic Email Templates</h3>
            {overview.emails.length === 0 ? (
              <p className="text-xs text-zinc-500">No email templates found in Mautic.</p>
            ) : (
              <div className="space-y-2.5">
                {overview.emails.map((em) => (
                  <div
                    key={em.id}
                    className="p-3 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">{em.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${
                            em.isPublished
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                              : "bg-zinc-900 border-zinc-700 text-zinc-400"
                          }`}
                        >
                          {em.isPublished ? "ENABLED" : "DISABLED"}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">{em.subject}</div>
                      <div className="text-[10px] font-mono text-zinc-500 mt-1">
                        Sent: {em.sentCount} | Read: {em.readCount} | Type: {em.emailType}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyAction === `toggle-email-${em.id}`}
                        onClick={() => handleTogglePublish("email", em.id, em.isPublished)}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-300 cursor-pointer disabled:opacity-50"
                      >
                        {em.isPublished ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        disabled={!em.isPublished || busyAction === `email-${em.id}`}
                        onClick={() => handleSendEmail(em)}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer disabled:opacity-50"
                      >
                        {busyAction === `email-${em.id}`
                          ? "Sending..."
                          : em.emailType === "template"
                          ? "Send Synced"
                          : "Send"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mautic Campaigns */}
          <div className="p-5 rounded-xl bg-[#121215] border border-[#27272a] space-y-3">
            <h3 className="text-sm font-bold text-white">Mautic Campaigns</h3>
            {overview.campaigns.length === 0 ? (
              <p className="text-xs text-zinc-500">No campaigns found in Mautic.</p>
            ) : (
              <div className="space-y-2.5">
                {overview.campaigns.map((cp) => (
                  <div
                    key={cp.id}
                    className="p-3 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">{cp.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${
                            cp.isPublished
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                              : "bg-zinc-900 border-zinc-700 text-zinc-400"
                          }`}
                        >
                          {cp.isPublished ? "ENABLED" : "PAUSED"}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-zinc-500 mt-1">
                        ID #{cp.id} | {cp.isPublished ? "PUBLISHED" : "UNPUBLISHED"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyAction === `toggle-campaign-${cp.id}`}
                        onClick={() => handleTogglePublish("campaign", cp.id, cp.isPublished)}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-300 cursor-pointer disabled:opacity-50"
                      >
                        {cp.isPublished ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        disabled={!cp.isPublished || busyAction === `campaign-${cp.id}`}
                        onClick={() => handleTriggerCampaign(cp.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold text-emerald-300 cursor-pointer disabled:opacity-50"
                      >
                        {busyAction === `campaign-${cp.id}` ? "Enrolling..." : "Enroll Contacts"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Contacts Table */}
      {overview && (
        <div className="rounded-xl bg-[#121215] border border-[#27272a] overflow-hidden">
          <div className="p-4 border-b border-[#27272a] flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-white">Synced Mautic Contacts</h3>
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder="Filter contacts by email, company, tag..."
              className="px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#27272a] text-xs text-white w-full sm:w-72"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#27272a] bg-[#18181b]/60 text-[11px] font-mono text-zinc-400">
                  <th className="py-2.5 px-3">ID</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Company</th>
                  <th className="py-2.5 px-3">Points</th>
                  <th className="py-2.5 px-3">Tags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {filteredContacts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-zinc-500">
                      No Mautic contacts match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredContacts.map((c) => (
                    <tr key={c.id} className="hover:bg-[#18181b]/40">
                      <td className="py-2.5 px-3 font-mono text-zinc-400">#{c.id}</td>
                      <td className="py-2.5 px-3 text-white font-medium">{c.email}</td>
                      <td className="py-2.5 px-3 text-zinc-300">
                        {`${c.firstName} ${c.lastName}`.trim() || "-"}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-300">{c.company || "-"}</td>
                      <td className="py-2.5 px-3 font-mono text-cyan-400">{c.points}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {c.tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-[10px] font-mono text-zinc-300"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
