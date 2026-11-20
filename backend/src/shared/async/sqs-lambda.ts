import {
    SQS_QUEUE_NAMES,
    type SqsQueueName,
} from "../../config/runtime-env.js";
import { processAnalyticsRequestOutcomeJob } from
    "../../features/analytics/analytics.worker.js";
import { processUsageUpdatedAnomalyJob } from
    "../../features/anomaly/anomaly.worker.js";
import { processRequestCompletedBillingJob } from
    "../../features/billing/billing.worker.js";
import { processProviderHealthCheckJob } from
    "../../features/providers/provider-health.worker.js";
import { processEnqueueRecoveryScanJob } from
    "../../features/recovery/enqueue-recovery.worker.js";
import { logger } from "../lib/logger.js";
import { connectMongo } from "../lib/mongo.js";
import { initializeEncryption } from "../security/encryption.js";
import { assertEncryptionStorageReady } from
    "../security/encryption-readiness.js";
import {
    parseAnalyticsRequestOutcomeJob,
    parseAsyncEnqueueRecoveryScanJob,
    parseProviderHealthCheckJob,
    parseRequestCompletedJob,
    parseUsageUpdatedJob,
    type SafeWorkerJobContext,
} from "./job-contract.js";

interface SqsRecord {
    readonly messageId: string;
    readonly body: string;
    readonly eventSourceARN: string;
    readonly attributes?: Readonly<{
        readonly ApproximateReceiveCount?: string;
    }>;
}

interface SqsBatchEvent {
    readonly Records: readonly SqsRecord[];
}

interface SqsBatchResponse {
    readonly batchItemFailures: readonly {
        readonly itemIdentifier: string;
    }[];
}

type SqsJobProcessor = (
    job: unknown,
    context: SafeWorkerJobContext,
) => Promise<unknown>;

type SqsJobProcessors = Readonly<Record<SqsQueueName, SqsJobProcessor>>;

type RuntimeInitializer = () => Promise<void>;

const defaultProcessors: SqsJobProcessors = Object.freeze({
    "billing-queue": async (job, context) =>
        processRequestCompletedBillingJob(
            parseRequestCompletedJob(job),
            context,
        ),
    "analytics-queue": async (job, context) =>
        processAnalyticsRequestOutcomeJob(
            parseAnalyticsRequestOutcomeJob(job),
            context,
        ),
    "anomaly-queue": async (job, context) =>
        processUsageUpdatedAnomalyJob(parseUsageUpdatedJob(job), context),
    "health-check-queue": async (job, context) =>
        processProviderHealthCheckJob(
            parseProviderHealthCheckJob(job),
            context,
        ),
    "enqueue-recovery-queue": async (job, context) =>
        processEnqueueRecoveryScanJob(
            parseAsyncEnqueueRecoveryScanJob(job),
            context,
        ),
});

export function createSqsBatchHandler(
    processors: SqsJobProcessors,
    initializeRuntime: RuntimeInitializer,
) {
    let initialization: Promise<void> | undefined;

    return async function handleSqsBatch(
        event: SqsBatchEvent,
    ): Promise<SqsBatchResponse> {
        initialization ??= initializeRuntime().catch((error: unknown) => {
            initialization = undefined;
            throw error;
        });

        await initialization;

        const failures: { itemIdentifier: string }[] = [];

        for (const record of event.Records) {
            try {
                await processRecord(record, processors);
            } catch {
                failures.push({ itemIdentifier: record.messageId });
                logger.warn(
                    {
                        errorCode: "SQS_JOB_PROCESSING_FAILED",
                        event: "queue.job.processing_failed",
                        messageId: record.messageId,
                    },
                    "SQS job processing failed",
                );
            }
        }

        return Object.freeze({
            batchItemFailures: Object.freeze(failures),
        });
    };
}

export const handler = createSqsBatchHandler(
    defaultProcessors,
    initializeSqsRuntime,
);

async function initializeSqsRuntime(): Promise<void> {
    initializeEncryption();
    await connectMongo();
    await assertEncryptionStorageReady();
}

async function processRecord(
    record: SqsRecord,
    processors: SqsJobProcessors,
): Promise<void> {
    const queueName = getQueueName(record.eventSourceARN);
    const payload = parseQueuePayload(queueName, JSON.parse(record.body));
    const requestId = getRequestId(payload);
    const context: SafeWorkerJobContext = {
        attemptsMade: getAttemptsMade(record),
        jobId: record.messageId,
        requestId,
        log: logger.child({
            jobId: record.messageId,
            queue: queueName,
            requestId,
            service: "proxiai-worker",
        }),
    };

    await processors[queueName](payload, context);
}

function getQueueName(queueArn: string): SqsQueueName {
    const queueName = queueArn.split(":").at(-1);
    const approved = SQS_QUEUE_NAMES.find((value) => value === queueName);

    if (approved === undefined) {
        throw new Error("SQS event source is not approved.");
    }

    return approved;
}

function parseQueuePayload(queueName: SqsQueueName, value: unknown): unknown {
    switch (queueName) {
        case "billing-queue":
            return parseRequestCompletedJob(value);
        case "analytics-queue":
            return parseAnalyticsRequestOutcomeJob(value);
        case "anomaly-queue":
            return parseUsageUpdatedJob(value);
        case "health-check-queue":
            return parseProviderHealthCheckJob(value);
        case "enqueue-recovery-queue":
            return parseAsyncEnqueueRecoveryScanJob(value);
    }
}

function getRequestId(value: unknown): string {
    if (typeof value !== "object" || value === null
        || !("requestId" in value) || typeof value.requestId !== "string") {
        throw new Error("SQS job request identifier is unavailable.");
    }

    return value.requestId;
}

function getAttemptsMade(record: SqsRecord): number {
    const receiveCount = Number(
        record.attributes?.ApproximateReceiveCount ?? "1",
    );

    if (!Number.isSafeInteger(receiveCount) || receiveCount < 1) {
        return 0;
    }

    return receiveCount - 1;
}
