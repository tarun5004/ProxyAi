import { z } from "zod";
import type { Logger } from "pino";

import {
    ENABLED_PRODUCTION_PROVIDER_IDS,
    PROVIDER_IDS,
} from "../../features/providers/provider.types.js";

export const ASYNC_JOB_SCHEMA_VERSION = 1 as const;
export const ASYNC_JOB_ATTEMPTS = 3;
export const ASYNC_BACKOFF_DELAY_MS = 1_000;
export const REQUEST_COMPLETED_JOB_TYPE = "request.completed" as const;
export const REQUEST_BLOCKED_JOB_TYPE = "request.blocked" as const;
export const USAGE_UPDATED_JOB_TYPE = "usage.updated" as const;
export const PROVIDER_HEALTH_CHECK_JOB_TYPE =
    "provider.health_check" as const;
export const ASYNC_ENQUEUE_RECOVERY_SCAN_JOB_TYPE =
    "async.enqueue_recovery_scan" as const;
export const REQUEST_COMPLETED_STATUSES = [
    "COMPLETED",
    "FAILED",
    "INTERRUPTED",
] as const;
export const REQUEST_POLICY_ACTIONS = [
    "ALLOW",
    "ALLOW_WITH_MASK",
] as const;

const uuidV4Schema = z.uuid({ version: "v4" });
const utcDateSchema = z
    .string()
    .regex(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/)
    .refine((value) => {
        const date = new Date(`${value}T00:00:00.000Z`);

        return !Number.isNaN(date.getTime())
            && date.toISOString().slice(0, 10) === value;
    });
const nonNegativeSafeIntegerSchema = z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER);

const tokenUsageSchema = z
    .strictObject({
        inputTokens: nonNegativeSafeIntegerSchema,
        outputTokens: nonNegativeSafeIntegerSchema,
        totalTokens: nonNegativeSafeIntegerSchema,
    })
    .refine(
        (usage) => usage.totalTokens
            === usage.inputTokens + usage.outputTokens,
        {
            message: "Token totals are inconsistent.",
            path: ["totalTokens"],
        },
    );

const requestCompletedJobSchema = z.strictObject({
    schemaVersion: z.literal(ASYNC_JOB_SCHEMA_VERSION),
    jobType: z.literal(REQUEST_COMPLETED_JOB_TYPE),
    requestId: uuidV4Schema,
    orgId: uuidV4Schema,
    userId: uuidV4Schema,
    status: z.enum(REQUEST_COMPLETED_STATUSES),
    policyAction: z.enum(REQUEST_POLICY_ACTIONS),
    providerId: z.enum(PROVIDER_IDS),
    model: z
        .string()
        .min(1)
        .max(200)
        .refine((model) => model.trim() === model),
    usage: tokenUsageSchema.optional(),
    estimatedCostMicros: nonNegativeSafeIntegerSchema.optional(),
    occurredAt: z.string().datetime(),
});

const requestBlockedJobSchema = z.strictObject({
    schemaVersion: z.literal(ASYNC_JOB_SCHEMA_VERSION),
    jobType: z.literal(REQUEST_BLOCKED_JOB_TYPE),
    requestId: uuidV4Schema,
    orgId: uuidV4Schema,
    userId: uuidV4Schema,
    status: z.literal("BLOCKED"),
    policyAction: z.literal("BLOCK"),
    occurredAt: z.string().datetime(),
});

const analyticsRequestOutcomeJobSchema = z.discriminatedUnion(
    "jobType",
    [requestCompletedJobSchema, requestBlockedJobSchema],
);

const usageUpdatedJobSchema = z.strictObject({
    schemaVersion: z.literal(ASYNC_JOB_SCHEMA_VERSION),
    jobType: z.literal(USAGE_UPDATED_JOB_TYPE),
    requestId: uuidV4Schema,
    orgId: uuidV4Schema,
    userId: uuidV4Schema,
    observedDay: utcDateSchema,
    occurredAt: z.string().datetime(),
});

const providerHealthCheckJobSchema = z.strictObject({
    schemaVersion: z.literal(ASYNC_JOB_SCHEMA_VERSION),
    jobType: z.literal(PROVIDER_HEALTH_CHECK_JOB_TYPE),
    requestId: uuidV4Schema,
    providerId: z.enum(ENABLED_PRODUCTION_PROVIDER_IDS),
    occurredAt: z.string().datetime(),
});

const asyncEnqueueRecoveryScanJobSchema = z.strictObject({
    schemaVersion: z.literal(ASYNC_JOB_SCHEMA_VERSION),
    jobType: z.literal(ASYNC_ENQUEUE_RECOVERY_SCAN_JOB_TYPE),
    requestId: uuidV4Schema,
    occurredAt: z.string().datetime(),
});

export type RequestCompletedJob = Readonly<
    z.infer<typeof requestCompletedJobSchema>
>;
export type RequestBlockedJob = Readonly<
    z.infer<typeof requestBlockedJobSchema>
>;
export type AnalyticsRequestOutcomeJob = Readonly<
    z.infer<typeof analyticsRequestOutcomeJobSchema>
>;
export type UsageUpdatedJob = Readonly<
    z.infer<typeof usageUpdatedJobSchema>
>;
export type ProviderHealthCheckJob = Readonly<
    z.infer<typeof providerHealthCheckJobSchema>
>;
export type AsyncEnqueueRecoveryScanJob = Readonly<
    z.infer<typeof asyncEnqueueRecoveryScanJobSchema>
>;
export type RequestCompletedStatus =
    (typeof REQUEST_COMPLETED_STATUSES)[number];
export type RequestOutcomeStatus = RequestCompletedStatus | "BLOCKED";
export type RequestOutcomePolicyAction =
    (typeof REQUEST_POLICY_ACTIONS)[number] | "BLOCK";

export class InvalidAsyncJobPayloadError extends Error {
    public constructor() {
        super("Async job payload validation failed.");
        this.name = "InvalidAsyncJobPayloadError";
    }
}

export class TerminalAsyncJobError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = "TerminalAsyncJobError";
    }
}

export interface SafeWorkerJobContext {
    readonly requestId: string;
    readonly jobId: string;
    readonly attemptsMade: number;
    readonly log: Logger;
}

export function parseRequestCompletedJob(
    input: unknown,
): RequestCompletedJob {
    const result = requestCompletedJobSchema.safeParse(input);

    if (!result.success) {
        throw new InvalidAsyncJobPayloadError();
    }

    return Object.freeze({
        ...result.data,
        ...(result.data.usage === undefined
            ? {}
            : { usage: Object.freeze(result.data.usage) }),
    });
}

export function parseAnalyticsRequestOutcomeJob(
    input: unknown,
): AnalyticsRequestOutcomeJob {
    const result = analyticsRequestOutcomeJobSchema.safeParse(input);

    if (!result.success) {
        throw new InvalidAsyncJobPayloadError();
    }

    return Object.freeze({
        ...result.data,
        ...(
            result.data.jobType === REQUEST_COMPLETED_JOB_TYPE
            && result.data.usage !== undefined
                ? { usage: Object.freeze(result.data.usage) }
                : {}
        ),
    });
}

export function parseUsageUpdatedJob(input: unknown): UsageUpdatedJob {
    const result = usageUpdatedJobSchema.safeParse(input);

    if (!result.success) {
        throw new InvalidAsyncJobPayloadError();
    }

    return Object.freeze(result.data);
}

export function parseProviderHealthCheckJob(
    input: unknown,
): ProviderHealthCheckJob {
    const result = providerHealthCheckJobSchema.safeParse(input);

    if (!result.success) {
        throw new InvalidAsyncJobPayloadError();
    }

    return Object.freeze(result.data);
}

export function parseAsyncEnqueueRecoveryScanJob(
    input: unknown,
): AsyncEnqueueRecoveryScanJob {
    const result = asyncEnqueueRecoveryScanJobSchema.safeParse(input);

    if (!result.success) {
        throw new InvalidAsyncJobPayloadError();
    }

    return Object.freeze(result.data);
}
