"use client";

import { ArrowLeft, ArrowRight, CircleNotch, ShieldCheck } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { BrandLogo } from "@/components/layout/brand-logo";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";

import { useAuth } from "./auth-provider";

export const DEMO_HEALTH_POLL_INTERVAL_MS = 4_000;
export const DEMO_HEALTH_ATTEMPT_TIMEOUT_MS = DEMO_HEALTH_POLL_INTERVAL_MS;
export const DEMO_WAKE_TIMEOUT_MS = 120_000;
const DEMO_ORGANISATION_SLUG = "novastack";
const DEMO_ADMIN_EMAIL = "admin-demo@novastack.demo";

type WakePhase = "idle" | "waking" | "ready" | "error";

interface WaitForDemoBackendInput {
    readonly signal: AbortSignal;
    readonly checkHealth?: (signal: AbortSignal) => Promise<boolean>;
    readonly sleep?: (durationMs: number, signal: AbortSignal) => Promise<void>;
    readonly now?: () => number;
}

async function checkDemoHealth(signal: AbortSignal): Promise<boolean> {
    try {
        const response = await fetch("/health/ready", {
            cache: "no-store",
            signal,
        });
        return response.ok;
    } catch {
        return false;
    }
}

async function runBoundedHealthCheck(
    checkHealth: (signal: AbortSignal) => Promise<boolean>,
    parentSignal: AbortSignal,
    timeoutMs: number,
): Promise<boolean> {
    const attemptController = new AbortController();
    const abortAttempt = () => attemptController.abort(parentSignal.reason);
    const timeout = window.setTimeout(
        () => attemptController.abort(),
        timeoutMs,
    );

    if (parentSignal.aborted) {
        abortAttempt();
    } else {
        parentSignal.addEventListener("abort", abortAttempt, { once: true });
    }

    try {
        return await checkHealth(attemptController.signal);
    } catch {
        return false;
    } finally {
        window.clearTimeout(timeout);
        parentSignal.removeEventListener("abort", abortAttempt);
    }
}

function sleepWithSignal(
    durationMs: number,
    signal: AbortSignal,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const timeout = window.setTimeout(resolve, durationMs);
        signal.addEventListener("abort", () => {
            window.clearTimeout(timeout);
            reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
    });
}

export async function waitForDemoBackend({
    signal,
    checkHealth = checkDemoHealth,
    sleep = sleepWithSignal,
    now = Date.now,
}: WaitForDemoBackendInput): Promise<boolean> {
    const deadline = now() + DEMO_WAKE_TIMEOUT_MS;

    while (!signal.aborted) {
        const remainingMs = deadline - now();
        const attemptStartedAt = now();

        if (remainingMs <= 0) {
            return false;
        }

        if (await runBoundedHealthCheck(
            checkHealth,
            signal,
            Math.min(DEMO_HEALTH_ATTEMPT_TIMEOUT_MS, remainingMs),
        )) {
            return true;
        }

        const remainingAfterAttemptMs = deadline - now();

        if (remainingAfterAttemptMs <= 0) {
            return false;
        }

        const attemptElapsedMs = now() - attemptStartedAt;
        const pollDelayMs = Math.max(
            0,
            DEMO_HEALTH_POLL_INTERVAL_MS - attemptElapsedMs,
        );

        if (pollDelayMs > 0) {
            await sleep(
                Math.min(pollDelayMs, remainingAfterAttemptMs),
                signal,
            );
        }
    }

    return false;
}

export function PublicAdminDemoScreen({
    expired = false,
}: Readonly<{ expired?: boolean }>) {
    const auth = useAuth();
    const router = useRouter();
    const abortController = useRef<AbortController | null>(null);
    const [phase, setPhase] = useState<WakePhase>("idle");
    const [password, setPassword] = useState("");
    const hydrated = useHydrated();

    useEffect(() => () => abortController.current?.abort(), []);

    async function startDemo(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        abortController.current?.abort();
        const controller = new AbortController();
        abortController.current = controller;
        setPhase("waking");

        try {
            const ready = await waitForDemoBackend({
                signal: controller.signal,
            });

            if (!ready) {
                setPhase("error");
                return;
            }

            setPhase("ready");
            await auth.startPublicAdminDemo({
                organisationSlug: DEMO_ORGANISATION_SLUG,
                email: DEMO_ADMIN_EMAIL,
                password,
            });
            router.replace("/admin");
        } catch {
            if (!controller.signal.aborted) {
                setPhase("error");
            }
        }
    }

    const busy = phase === "waking" || phase === "ready";

    return (
        <main className="grid min-h-dvh place-items-center bg-app-bg px-5 py-8">
            <section className="grid w-full min-w-0 max-w-lg justify-items-center gap-5 rounded-2xl border border-border-default bg-surface px-4 py-6 text-center shadow-soft sm:gap-7 sm:px-12 sm:py-10">
                <Link
                    className="rounded focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-brand/25"
                    href="/"
                    aria-label="Back to ProxiAI home"
                >
                    <BrandLogo compact />
                </Link>

                <div className="grid justify-items-center gap-3">
                    <span className="grid size-12 place-items-center rounded-full bg-brand-soft text-brand">
                        <ShieldCheck size={26} weight="fill" aria-hidden="true" />
                    </span>
                    <h1 className="text-3xl font-bold tracking-[-0.04em]">
                        {expired ? "Your demo session has expired." : "Live Read-Only Demo"}
                    </h1>
                    <p className="max-w-md text-sm leading-6 text-text-soft">
                        Use your demo credentials to view live admin settings without changing them.
                    </p>
                </div>

                <form
                    className="grid w-full gap-4 text-left"
                    onSubmit={(event) => void startDemo(event)}
                >
                    <label className="grid gap-1.5 text-sm font-medium text-text-primary">
                        Organisation slug
                        <input
                            className="min-h-11 rounded-lg border border-border-default bg-app-bg px-3 text-text-soft"
                            value={DEMO_ORGANISATION_SLUG}
                            readOnly
                        />
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium text-text-primary">
                        Email
                        <input
                            className="min-h-11 rounded-lg border border-border-default bg-app-bg px-3 text-text-soft"
                            type="email"
                            value={DEMO_ADMIN_EMAIL}
                            readOnly
                        />
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium text-text-primary">
                        Password
                        <input
                            className="min-h-11 rounded-lg border border-border-default bg-surface px-3 text-text-primary focus:border-brand focus:outline-none"
                            type="password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            autoComplete="off"
                            disabled={!hydrated || busy}
                            required
                        />
                    </label>

                <div className="min-h-13 text-sm text-text-soft" aria-live="polite">
                    {phase === "waking" ? (
                        <div className="grid justify-items-center gap-2">
                            <CircleNotch className="animate-spin text-brand" size={22} aria-hidden="true" />
                            <strong className="text-text-primary">Waking demo service…</strong>
                            <span>This may take up to 1–2 minutes after inactivity.</span>
                        </div>
                    ) : null}
                    {phase === "ready" ? (
                        <div className="grid justify-items-center gap-2 text-brand-dark">
                            <ShieldCheck size={22} weight="fill" aria-hidden="true" />
                            <strong>Demo service ready</strong>
                            <span>Starting your secure six-minute session…</span>
                        </div>
                    ) : null}
                    {phase === "error" ? (
                        <p role="alert" className="text-danger">
                            The demo service is not ready yet. Please try again shortly.
                        </p>
                    ) : null}
                    {phase === "idle" ? (
                        <p>The AWS serverless backend may take 1–2 minutes to wake after inactivity.</p>
                    ) : null}
                </div>

                    <Button
                        className="inline-flex min-h-11.5 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-brand px-5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        loading={busy}
                        disabled={!hydrated || busy || password.length === 0}
                    >
                        {expired ? "Login again" : "Login to Admin Demo"}
                        <ArrowRight size={16} weight="bold" aria-hidden="true" />
                    </Button>
                </form>

                <Link className="inline-flex items-center gap-2 text-sm font-medium text-text-soft hover:text-text-primary" href="/login">
                    <ArrowLeft size={16} aria-hidden="true" />
                    Private account login
                </Link>
            </section>
        </main>
    );
}
