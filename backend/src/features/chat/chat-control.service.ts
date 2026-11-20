import { createHmac } from "node:crypto";

import { env } from "../../config/env.js";
import {
    rateLimitStore,
    type RateLimitStore,
} from "../../shared/control-state/rate-limit.store.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { OrganisationPlan } from "../organisations/organisation.types.js";

export const CHAT_RATE_LIMIT_WINDOW_MS = 60 * 1_000;

export const CHAT_RATE_LIMITS = Object.freeze({
    FREE: Object.freeze({
        userRpm: env.CHAT_RATE_LIMIT_FREE_USER_RPM,
        organisationRpm: env.CHAT_RATE_LIMIT_FREE_ORG_RPM,
    }),
    PRO: Object.freeze({
        userRpm: env.CHAT_RATE_LIMIT_PRO_USER_RPM,
        organisationRpm: env.CHAT_RATE_LIMIT_PRO_ORG_RPM,
    }),
    ENTERPRISE: Object.freeze({
        userRpm: env.CHAT_RATE_LIMIT_ENTERPRISE_USER_RPM,
        organisationRpm: env.CHAT_RATE_LIMIT_ENTERPRISE_ORG_RPM,
    }),
} satisfies Record<OrganisationPlan, ChatRateLimitPair>);

interface ChatRateLimitPair {
    readonly userRpm: number;
    readonly organisationRpm: number;
}

const controlSecret = Buffer.from(
    env.AUTH_RATE_LIMIT_SECRET,
    "base64url",
);
export interface ChatControlService {
    consumeRateLimit(input: {
        orgId: string;
        userId: string;
        plan: OrganisationPlan;
    }): Promise<void>;
}

export function createChatControlService(
    store: RateLimitStore = rateLimitStore,
): ChatControlService {
    return {
        async consumeRateLimit(input) {
            const limits = CHAT_RATE_LIMITS[input.plan];
            const userKey = deriveControlKey(
                "rate-user",
                input.orgId,
                input.userId,
            );
            const organisationKey = deriveControlKey(
                "rate-organisation",
                input.orgId,
            );
            let userResult: Awaited<ReturnType<RateLimitStore["increment"]>>;
            let organisationResult: Awaited<ReturnType<RateLimitStore["increment"]>>;

            try {
                [userResult, organisationResult] = await Promise.all([
                    store.increment(userKey, CHAT_RATE_LIMIT_WINDOW_MS),
                    store.increment(
                        organisationKey,
                        CHAT_RATE_LIMIT_WINDOW_MS,
                    ),
                ]);
            } catch {
                throw dependencyUnavailable();
            }

            const retryTtl = Math.max(
                userResult.count > limits.userRpm
                    ? userResult.retryAfterMs
                    : 0,
                organisationResult.count > limits.organisationRpm
                    ? organisationResult.retryAfterMs
                    : 0,
            );

            if (retryTtl > 0) {
                throw new AppError(
                    429,
                    "RATE_LIMITED",
                    "Too many chat requests.",
                    {
                        retryAfterSeconds: Math.max(
                            1,
                            Math.ceil(retryTtl / 1_000),
                        ),
                    },
                );
            }
        },
    };
}

export const chatControlService = createChatControlService();

function deriveControlKey(
    purpose: "rate-user" | "rate-organisation",
    ...trustedIdentifiers: readonly string[]
): string {
    const digest = createHmac("sha256", controlSecret)
        .update(`chat:${purpose}`)
        .update("\0")
        .update(trustedIdentifiers.join("\0"))
        .digest("hex");

    return `chat:${purpose}:${digest}`;
}

function dependencyUnavailable(): AppError {
    return new AppError(
        503,
        "DEPENDENCY_UNAVAILABLE",
        "Chat processing is temporarily unavailable.",
    );
}
