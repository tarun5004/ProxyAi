import { createHash } from "node:crypto";

import type { Job, Queue } from "bullmq";

import { runtimeEnv } from "../../config/runtime-env.js";
import {
    connectManagedQueue,
    createManagedQueue,
    recordQueueEnqueued,
} from "../../shared/async/bullmq.js";
import {
    parseUsageUpdatedJob,
    type UsageUpdatedJob,
} from "../../shared/async/job-contract.js";
import {
    publishSqsJob,
    type AsyncJobReceipt,
} from "../../shared/async/sqs.js";
import { logger } from "../../shared/lib/logger.js";

export const ANOMALY_QUEUE_NAME = "anomaly-queue";

type AnomalyQueue = Queue<
    UsageUpdatedJob,
    void,
    UsageUpdatedJob["jobType"]
>;

let anomalyQueue: AnomalyQueue | undefined;

export function getAnomalyQueue(): AnomalyQueue {
    anomalyQueue ??= createManagedQueue<
        UsageUpdatedJob,
        void,
        UsageUpdatedJob["jobType"]
    >(ANOMALY_QUEUE_NAME);

    return anomalyQueue;
}

export async function connectAnomalyQueue(): Promise<void> {
    if (runtimeEnv.ASYNC_BACKEND === "sqs") {
        return;
    }

    await connectManagedQueue(getAnomalyQueue());
}

export async function enqueueUsageUpdatedJob(
    input: unknown,
    dependencies: {
        readonly backend: "bullmq" | "sqs";
        readonly publish: typeof publishSqsJob;
    } = {
        backend: runtimeEnv.ASYNC_BACKEND,
        publish: publishSqsJob,
    },
): Promise<Job<UsageUpdatedJob, void, UsageUpdatedJob["jobType"]>
    | AsyncJobReceipt> {
    const payload = parseUsageUpdatedJob(input);
    const jobId = createAnomalyJobId(payload);

    try {
        if (dependencies.backend === "sqs") {
            return await dependencies.publish(
                ANOMALY_QUEUE_NAME,
                jobId,
                payload,
            );
        }

        const job = await getAnomalyQueue().add(
            payload.jobType,
            payload,
            {
                jobId,
            },
        );

        recordQueueEnqueued(ANOMALY_QUEUE_NAME);
        return job;
    } catch {
        logger.error(
            {
                errorCode: "ASYNC_ENQUEUE_FAILED",
                event: "queue.job.enqueue_failed",
                jobType: payload.jobType,
                queue: ANOMALY_QUEUE_NAME,
                requestId: payload.requestId,
            },
            "Async job enqueue failed",
        );

        throw new Error("Async job enqueue failed.");
    }
}

function createAnomalyJobId(payload: UsageUpdatedJob): string {
    const scopeDigest = createHash("sha256")
        .update(payload.orgId)
        .update("\0")
        .update(payload.userId)
        .update("\0")
        .update(payload.requestId)
        .digest("hex");

    return `anomaly-usage-updated-${scopeDigest}`;
}
