import type { Job } from "bullmq";
import type { Queue } from "bullmq";

import {
    connectManagedQueue,
    createManagedQueue,
    recordQueueEnqueued,
} from "../../shared/async/bullmq.js";
import {
    parseRequestCompletedJob,
    REQUEST_COMPLETED_JOB_TYPE,
    type RequestCompletedJob,
} from "../../shared/async/job-contract.js";
import { logger } from "../../shared/lib/logger.js";
import { runtimeEnv } from "../../config/runtime-env.js";
import {
    publishSqsJob,
    type AsyncJobReceipt,
} from "../../shared/async/sqs.js";

export const BILLING_QUEUE_NAME = "billing-queue";

type BillingQueue = Queue<
    RequestCompletedJob,
    void,
    typeof REQUEST_COMPLETED_JOB_TYPE
>;

let billingQueue: BillingQueue | undefined;

export function getBillingQueue(): BillingQueue {
    billingQueue ??= createManagedQueue<
        RequestCompletedJob,
        void,
        typeof REQUEST_COMPLETED_JOB_TYPE
    >(BILLING_QUEUE_NAME);

    return billingQueue;
}

export async function connectBillingQueue(): Promise<void> {
    if (runtimeEnv.ASYNC_BACKEND === "sqs") {
        return;
    }

    await connectManagedQueue(getBillingQueue());
}

export async function enqueueRequestCompletedJob(
    input: unknown,
    dependencies: {
        readonly backend: "bullmq" | "sqs";
        readonly publish: typeof publishSqsJob;
    } = {
        backend: runtimeEnv.ASYNC_BACKEND,
        publish: publishSqsJob,
    },
): Promise<Job<
    RequestCompletedJob,
    void,
    typeof REQUEST_COMPLETED_JOB_TYPE
> | AsyncJobReceipt> {
    const payload = parseRequestCompletedJob(input);
    const jobId = createBillingJobId(payload.requestId);

    try {
        if (dependencies.backend === "sqs") {
            return await dependencies.publish(
                BILLING_QUEUE_NAME,
                jobId,
                payload,
            );
        }

        const job = await getBillingQueue().add(
            REQUEST_COMPLETED_JOB_TYPE,
            payload,
            {
                jobId,
            },
        );

        recordQueueEnqueued(BILLING_QUEUE_NAME);
        return job;
    } catch {
        logger.error(
            {
                errorCode: "ASYNC_ENQUEUE_FAILED",
                event: "queue.job.enqueue_failed",
                queue: BILLING_QUEUE_NAME,
                requestId: payload.requestId,
            },
            "Async job enqueue failed",
        );

        throw new Error("Async job enqueue failed.");
    }
}

export function createBillingJobId(requestId: string): string {
    return `billing-request-completed-${requestId}`;
}
