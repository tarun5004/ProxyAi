"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { BrandLogo } from "@/components/layout/brand-logo";
import { PublicAdminDemoBanner } from "@/features/auth/public-admin-demo-banner";

import { AdminDashboard, type AdminApi } from "./admin-dashboard";
import type { AdminAuditListOptions } from "./admin.api";
import type { AdminAlertItem, AdminAuditItem, AdminBilling, AdminLogItem, AdminSummary, AdminTeamItem, AdminUserItem } from "./admin.types";

const sampleUserId = "11111111-1111-4111-8111-111111111111";
const sampleTeamId = "22222222-2222-4222-8222-222222222222";
const sampleAlertId = "33333333-3333-4333-8333-333333333333";

function envelope<Data>(data: Data) {
    return { success: true as const, data, meta: { requestId: "sample", nextCursor: null } };
}

function createPreviewApi(): AdminApi {
    const now = new Date().toISOString();
    const timestamp = new Date(Date.now() - 3_600_000).toISOString();
    const user: AdminUserItem = {
        userId: sampleUserId, displayName: "Alex Sample", email: "alex@example.invalid",
        role: "EMPLOYEE", permissions: ["chat:send", "chat:view_own"], teamId: sampleTeamId,
        status: "ACTIVE", createdAt: timestamp, updatedAt: timestamp,
    };
    const team: AdminTeamItem = {
        teamId: sampleTeamId, name: "Design", isActive: true, createdBy: sampleUserId,
        memberCount: 1, createdAt: timestamp, updatedAt: timestamp,
    };
    const alert: AdminAlertItem = {
        alertId: sampleAlertId, userId: sampleUserId, observedDay: timestamp.slice(0, 10),
        type: "ANOMALY", severity: "HIGH", title: "Daily token usage anomaly",
        message: "Daily token usage exceeded the approved rolling baseline.",
        metadata: {
            observedTokens: 250, baselineAverageTokens: 100, baselineActiveDays: 3,
            baselineWindowStart: timestamp, baselineWindowEnd: timestamp, thresholdMultiplier: 2,
        },
        status: "OPEN", createdAt: timestamp, updatedAt: timestamp,
    };
    const logs: AdminLogItem[] = [{
        requestId: "44444444-4444-4444-8444-444444444444",
        userId: sampleUserId, status: "BLOCKED", policyAction: "BLOCK", createdAt: timestamp,
    }, {
        requestId: "55555555-5555-4555-8555-555555555555",
        userId: sampleUserId, status: "COMPLETED", policyAction: "ALLOW_WITH_MASK",
        providerId: "groq", model: "Sample model", totalTokens: 50, createdAt: timestamp,
    }];
    const audit: AdminAuditItem[] = [];
    const summary: AdminSummary = {
        period: "month", range: { from: timestamp, to: now },
        organisation: {
            name: "Sample organisation", plan: "FREE", retentionMode: "METADATA_ONLY",
            policy: { maskThreshold: 20, blockThreshold: 60, maxOutputTokensPerRequest: 1024 },
        },
        requests: { total: 2, completed: 1, blocked: 1, masked: 1, failed: 0, interrupted: 0 },
        usage: { knownRequestCount: 1, unknownRequestCount: 0, inputTokens: 20, outputTokens: 30, totalTokens: 50 },
        providerModels: [{ providerId: "groq", model: "Sample model", requestCount: 1 }],
        budget: { monthlyBudgetTokens: 1000, usedTokens: 50, remainingTokens: 950, remainingPercent: 95, exceeded: false },
        alerts: { open: 1 }, providerHealth: [{ providerId: "groq", state: "HEALTHY" }],
    };

    function record(action: AdminAuditItem["action"], resourceType: AdminAuditItem["resourceType"], occurredAt = new Date().toISOString()) {
        audit.unshift({
            auditId: crypto.randomUUID(), actorId: sampleUserId, actorType: "USER",
            action, outcome: "SUCCESS", resourceType, metadata: {}, requestId: crypto.randomUUID(), occurredAt,
        });
        return envelope(null);
    }

    function filterAudit({ dateFrom, dateTo, actorId, action }: AdminAuditListOptions) {
        return audit.filter((item) => Date.parse(item.occurredAt) >= Date.parse(dateFrom)
            && Date.parse(item.occurredAt) < Date.parse(dateTo) + 60_000
            && (!actorId || item.actorId === actorId) && (!action || item.action === action));
    }

    record("policy.block", "POLICY_DECISION", timestamp);
    record("policy.mask", "POLICY_DECISION", timestamp);

    return {
        getAdminSummary: async () => envelope(structuredClone(summary)),
        getAdminBilling: async () => envelope<AdminBilling>({
            period: now.slice(0, 7),
            budget: {
                tokenLimit: summary.budget.monthlyBudgetTokens, knownTokensUsed: 50,
                remainingKnownTokens: summary.budget.remainingTokens,
                exceededByKnownUsage: summary.budget.exceeded, accountingComplete: true,
            },
            totals: { requestCount: 2, knownUsageRequestCount: 1, unknownUsageRequestCount: 0, inputTokens: 20, outputTokens: 30, totalTokens: 50 },
            providerModels: summary.providerModels, unresolvedUsage: [],
        }),
        listAdminLogs: async () => envelope({ items: logs }),
        listAdminUsers: async () => envelope({ items: [{ ...user }] }),
        listAdminTeams: async () => envelope({ items: [{ ...team, memberCount: user.teamId ? 1 : 0 }] }),
        listAdminAlerts: async () => envelope({ items: [{ ...alert }] }),
        listAdminAudit: async (_sampleToken, filters) => envelope({ items: filterAudit(filters) }),
        updateAdminPolicy: async (_sampleToken, { monthlyTokenBudget, ...policy }) => {
            const next = { ...summary.organisation.policy, ...policy };
            if (Object.values(next).some((value) => !Number.isInteger(value))
                || next.maskThreshold < 0 || next.maskThreshold >= next.blockThreshold
                || next.blockThreshold > 100 || next.maxOutputTokensPerRequest < 1 || next.maxOutputTokensPerRequest > 4096
                || (monthlyTokenBudget !== undefined && (!Number.isSafeInteger(monthlyTokenBudget) || monthlyTokenBudget < 0))) {
                throw new Error("Invalid sample policy");
            }
            summary.organisation.policy = next;
            if (monthlyTokenBudget !== undefined) {
                const remaining = Math.max(0, monthlyTokenBudget - 50);
                summary.budget = {
                    ...summary.budget, monthlyBudgetTokens: monthlyTokenBudget,
                    remainingTokens: remaining, remainingPercent: monthlyTokenBudget ? remaining / monthlyTokenBudget * 100 : 0,
                    exceeded: monthlyTokenBudget < 50,
                };
            }
            return record("organisation.policy_changed", "ORGANISATION");
        },
        updateAdminRetention: async (_sampleToken, mode) => {
            summary.organisation.retentionMode = mode;
            return record("organisation.retention_changed", "ORGANISATION");
        },
        updateAdminUserRole: async (_sampleToken, _sampleUser, role) => {
            user.role = role;
            return record("user.role_changed", "USER");
        },
        updateAdminUserTeam: async (_sampleToken, _sampleUser, teamId) => {
            user.teamId = teamId ?? undefined;
            return record("user.team_changed", "USER");
        },
        updateAdminUserStatus: async (_sampleToken, _sampleUser, status) => {
            user.status = status;
            return record("user.status_changed", "USER");
        },
        revokeAdminUserSessions: async () => record("user.sessions_revoked", "AUTH_SESSION"),
        updateAdminAlert: async (_sampleToken, _sampleAlert, resolved) => {
            alert.status = resolved ? "RESOLVED" : "OPEN";
            summary.alerts.open = resolved ? 0 : 1;
            return record(resolved ? "alert.resolved" : "alert.reopened", "ALERT");
        },
        downloadAdminAudit: async (_sampleToken, dateFrom, dateTo, filters) => new Blob([
            "occurredAt,action,outcome\n",
            ...filterAudit({ dateFrom, dateTo, ...filters }).map((item) =>
                `${item.occurredAt},${item.action},${item.outcome}\n`),
        ], { type: "text/csv;charset=utf-8" }),
    };
}

const subscribeToHydration = () => () => undefined;

export function AdminDemoScreen() {
    const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
    const [session, setSession] = useState<{ api: AdminApi; expiresAt: string }>();

    if (session) {
        const end = () => setSession(undefined);
        return <>
            <PublicAdminDemoBanner expiresAt={session.expiresAt} onExpire={end} preview />
            <AdminDashboard preview={{ api: session.api, onExit: end }} />
        </>;
    }

    return (
        <main className="grid min-h-dvh place-items-center px-5 py-8">
            <section className="grid w-full max-w-lg justify-items-center gap-5 rounded-2xl border border-border-default p-6 text-center shadow-soft sm:p-10">
                <Link href="/" aria-label="Back to ProxiAI home"><BrandLogo compact /></Link>
                <h1 className="text-3xl font-bold">Try the admin dashboard</h1>
                <p className="text-sm leading-6 text-text-soft">Explore how ProxiAI checks AI requests and reports policy decisions. Try changing a policy, assigning a team, or exporting a sample audit. Nothing changes on the live system.</p>
                <button
                    className="min-h-12 w-full rounded-[10px] bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                    disabled={!hydrated}
                    onClick={() => setSession({
                        api: createPreviewApi(),
                        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
                    })}
                >
                    Start 5-minute demo
                </button>
                <Link className="text-sm font-medium text-brand-dark" href="/demo-admin?mode=live">Sign in to the live read-only demo</Link>
                <p className="text-xs leading-5 text-text-soft">The live demo runs on AWS serverless. After inactivity, its backend may take up to 1–2 minutes to wake. The sample demo does not wait for it.</p>
            </section>
        </main>
    );
}
