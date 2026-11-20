import { createHmac } from "node:crypto";

import { env } from "../../config/env.js";
import {
    rateLimitStore,
    type RateLimitStore,
} from "../../shared/control-state/rate-limit.store.js";
import { AppError } from "../../shared/errors/app-error.js";

export const LOGIN_RATE_LIMIT_ATTEMPTS = 10;
export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1_000;

const rateLimitSecret = Buffer.from(
    env.AUTH_RATE_LIMIT_SECRET,
    "base64url",
);
function deriveOpaqueKey(kind: string, value: string): string {
    return createHmac("sha256", rateLimitSecret)
        .update(kind)
        .update("\0")
        .update(value)
        .digest("hex");
}

export function deriveLoginRateLimitKeys(input: {
    ipAddress: string;
    organisationSlug: string;
    emailNormalized: string;
}): {
    accountKey: string;
    ipKey: string;
} {
    const accountIdentifier =
        `${input.organisationSlug}\0${input.emailNormalized}`;

    return {
        accountKey:
            `rate:login:account:${deriveOpaqueKey("account", accountIdentifier)}`,
        ipKey:
            `rate:login:ip:${deriveOpaqueKey("ip", input.ipAddress)}`,
    };
}

export function createLoginRateLimiter(
    store: RateLimitStore = rateLimitStore,
) {
    return {
        async consume(input: {
            ipAddress: string;
            organisationSlug: string;
            emailNormalized: string;
        }): Promise<void> {
            const keys = deriveLoginRateLimitKeys(input);

            let results: Awaited<ReturnType<RateLimitStore["increment"]>>[];

            try {
                results = await Promise.all(
                    [keys.ipKey, keys.accountKey].map(async (key) => {
                        return store.increment(
                            key,
                            LOGIN_RATE_LIMIT_WINDOW_MS,
                        );
                    }),
                );
            } catch {
                throw new AppError(
                    503,
                    "DEPENDENCY_UNAVAILABLE",
                    "Login is temporarily unavailable.",
                );
            }

            const exceededResult = results.find(
                (result) => result.count > LOGIN_RATE_LIMIT_ATTEMPTS,
            );

            if (exceededResult) {
                const retryAfterSeconds = Math.max(
                    1,
                    Math.ceil(exceededResult.retryAfterMs / 1_000),
                );

                throw new AppError(
                    429,
                    "RATE_LIMITED",
                    "Too many login attempts.",
                    {
                        retryAfterSeconds,
                    },
                );
            }
        },
    };
}

export const loginRateLimiter = createLoginRateLimiter();

export function createPublicDemoRateLimiter(
    store: RateLimitStore = rateLimitStore,
) {
    return {
        async consume(input: { readonly ipAddress: string }): Promise<void> {
            const key = `rate:demo-admin:ip:${deriveOpaqueKey(
                "demo-admin-ip",
                input.ipAddress,
            )}`;

            let result: Awaited<ReturnType<RateLimitStore["increment"]>>;

            try {
                result = await store.increment(
                    key,
                    LOGIN_RATE_LIMIT_WINDOW_MS,
                );
            } catch {
                throw new AppError(
                    503,
                    "DEPENDENCY_UNAVAILABLE",
                    "Login is temporarily unavailable.",
                );
            }

            if (result.count > LOGIN_RATE_LIMIT_ATTEMPTS) {
                throw new AppError(
                    429,
                    "RATE_LIMITED",
                    "Too many login attempts.",
                    {
                        retryAfterSeconds: Math.max(
                            1,
                            Math.ceil(result.retryAfterMs / 1_000),
                        ),
                    },
                );
            }
        },
    };
}

export const publicDemoRateLimiter = createPublicDemoRateLimiter();
