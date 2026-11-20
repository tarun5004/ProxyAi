import type { Job, Queue } from "bullmq";

import { runtimeEnv } from "../../config/runtime-env.js";
import {
    connectManagedQueue,
    createManagedQueue,
    recordQueueEnqueued,
} from "../../shared/async/bullmq.js";
import {
    parseAnalyticsRequestOutcomeJob,
    type AnalyticsRequestOutcomeJob,
} from "../../shared/async/job-contract.js";
import {
    publishSqsJob,
    type AsyncJobReceipt,
} from "../../shared/async/sqs.js";
import { logger } from "../../shared/lib/logger.js";

export const ANALYTICS_QUEUE_NAME = "analytics-queue";

type AnalyticsQueue = Queue<
    AnalyticsRequestOutcomeJob,
    void,
    AnalyticsRequestOutcomeJob["jobType"]
>;

let analyticsQueue: AnalyticsQueue | undefined;

export function getAnalyticsQueue(): AnalyticsQueue {
    analyticsQueue ??= createManagedQueue<
        AnalyticsRequestOutcomeJob,
        void,
        AnalyticsRequestOutcomeJob["jobType"]
    >(ANALYTICS_QUEUE_NAME);

    return analyticsQueue;
}

export async function connectAnalyticsQueue(): Promise<void> {
    if (runtimeEnv.ASYNC_BACKEND === "sqs") {
        return;
    }

    await connectManagedQueue(getAnalyticsQueue());
}

export async function enqueueAnalyticsRequestOutcomeJob(
    input: unknown,
    dependencies: {
        readonly backend: "bullmq" | "sqs";
        readonly publish: typeof publishSqsJob;
    } = {
        backend: runtimeEnv.ASYNC_BACKEND,
        publish: publishSqsJob,
    },
): Promise<Job<
    AnalyticsRequestOutcomeJob,
    void,
    AnalyticsRequestOutcomeJob["jobType"]
> | AsyncJobReceipt> {
    const payload = parseAnalyticsRequestOutcomeJob(input);
    const jobId = createAnalyticsJobId(
        payload.jobType,
        payload.requestId,
    );

    try {
        if (dependencies.backend === "sqs") {
            return await dependencies.publish(
                ANALYTICS_QUEUE_NAME,
                jobId,
                payload,
            );
        }

        const job = await getAnalyticsQueue().add(
            payload.jobType,
            payload,
            {
                jobId,
            },
        );

        recordQueueEnqueued(ANALYTICS_QUEUE_NAME);
        return job;
    } catch {
        logger.error(
            {
                errorCode: "ASYNC_ENQUEUE_FAILED",
                event: "queue.job.enqueue_failed",
                jobType: payload.jobType,
                queue: ANALYTICS_QUEUE_NAME,
                requestId: payload.requestId,
            },
            "Async job enqueue failed",
        );

        throw new Error("Async job enqueue failed.");
    }
}

export function createAnalyticsJobId(
    jobType: AnalyticsRequestOutcomeJob["jobType"],
    requestId: string,
): string {
    return `analytics-${jobType.replace(".", "-")}-${requestId}`;
}
