import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
    createSqsPublisher,
} from "../dist/shared/async/sqs.js";
import {
    createSqsBatchHandler,
} from "../dist/shared/async/sqs-lambda.js";
import {
    ASYNC_JOB_SCHEMA_VERSION,
    REQUEST_COMPLETED_JOB_TYPE,
} from "../dist/shared/async/job-contract.js";
import {
    createBillingJobId,
    enqueueRequestCompletedJob,
} from "../dist/features/billing/billing.queue.js";
import {
    createAnalyticsJobId,
    enqueueAnalyticsRequestOutcomeJob,
} from "../dist/features/analytics/analytics.queue.js";
import {
    enqueueUsageUpdatedJob,
} from "../dist/features/anomaly/anomaly.queue.js";

const queueUrls = Object.freeze({
    "analytics-queue": "https://sqs.ap-south-1.amazonaws.com/123/analytics",
    "anomaly-queue": "https://sqs.ap-south-1.amazonaws.com/123/anomaly",
    "billing-queue": "https://sqs.ap-south-1.amazonaws.com/123/billing",
    "enqueue-recovery-queue": "https://sqs.ap-south-1.amazonaws.com/123/recovery",
    "health-check-queue": "https://sqs.ap-south-1.amazonaws.com/123/health",
});

test("SQS publisher sends one safe JSON message to the selected queue", async () => {
    const commands = [];
    const publisher = createSqsPublisher({
        client: {
            async send(command) {
                commands.push(command);
                return { MessageId: "aws-message-id" };
            },
        },
        queueUrls,
    });
    const payload = createRequestCompletedJob();
    const receipt = await publisher.publish(
        "billing-queue",
        createBillingJobId(payload.requestId),
        payload,
    );

    assert.deepEqual(receipt, {
        id: createBillingJobId(payload.requestId),
        transport: "sqs",
    });
    assert.equal(commands.length, 1);
    assert.equal(commands[0].constructor.name, "SendMessageCommand");
    assert.equal(commands[0].input.QueueUrl, queueUrls["billing-queue"]);
    assert.deepEqual(JSON.parse(commands[0].input.MessageBody), payload);
    assert.equal(commands[0].input.MessageAttributes.jobId.StringValue, receipt.id);
});

test("billing producer validates before publishing and keeps deterministic IDs", async () => {
    const published = [];
    const publish = async (queueName, jobId, payload) => {
        published.push({ queueName, jobId, payload });
        return { id: jobId, transport: "sqs" };
    };
    const payload = createRequestCompletedJob();
    const receipt = await enqueueRequestCompletedJob(payload, {
        backend: "sqs",
        publish,
    });

    assert.equal(receipt.id, createBillingJobId(payload.requestId));
    assert.equal(published.length, 1);
    assert.equal(published[0].queueName, "billing-queue");
    assert.deepEqual(published[0].payload, payload);

    await assert.rejects(
        enqueueRequestCompletedJob({ requestId: "invalid" }, {
            backend: "sqs",
            publish,
        }),
        /validation failed/i,
    );
    assert.equal(published.length, 1);
});

test("analytics and anomaly producers use their dedicated SQS queues", async () => {
    const published = [];
    const dependencies = {
        backend: "sqs",
        async publish(queueName, jobId, payload) {
            published.push({ queueName, jobId, payload });
            return { id: jobId, transport: "sqs" };
        },
    };
    const requestJob = createRequestCompletedJob();
    const analyticsReceipt = await enqueueAnalyticsRequestOutcomeJob(
        requestJob,
        dependencies,
    );
    const usageJob = {
        schemaVersion: ASYNC_JOB_SCHEMA_VERSION,
        jobType: "usage.updated",
        requestId: requestJob.requestId,
        orgId: requestJob.orgId,
        userId: requestJob.userId,
        observedDay: "2026-11-20",
        occurredAt: requestJob.occurredAt,
    };
    const anomalyReceipt = await enqueueUsageUpdatedJob(usageJob, dependencies);

    assert.equal(
        analyticsReceipt.id,
        createAnalyticsJobId(requestJob.jobType, requestJob.requestId),
    );
    assert.equal(published[0].queueName, "analytics-queue");
    assert.equal(published[1].queueName, "anomaly-queue");
    assert.equal(anomalyReceipt.id.startsWith("anomaly-usage-updated-"), true);
});

test("Lambda batch handler reports only failed SQS records", async () => {
    const processed = [];
    const handler = createSqsBatchHandler({
        "billing-queue": async (job, context) => {
            processed.push({ queue: "billing-queue", job, context });
        },
        "analytics-queue": async (job, context) => {
            processed.push({ queue: "analytics-queue", job, context });
            throw new Error("temporary analytics failure");
        },
        "anomaly-queue": async () => undefined,
        "health-check-queue": async () => undefined,
        "enqueue-recovery-queue": async () => undefined,
    }, async () => undefined);
    const job = createRequestCompletedJob();
    const result = await handler({
        Records: [
            createSqsRecord("billing-message", "billing-queue", job, "1"),
            createSqsRecord("analytics-message", "analytics-queue", job, "2"),
        ],
    });

    assert.deepEqual(result, {
        batchItemFailures: [{ itemIdentifier: "analytics-message" }],
    });
    assert.equal(processed.length, 2);
    assert.equal(processed[0].context.attemptsMade, 0);
    assert.equal(processed[1].context.attemptsMade, 1);
    assert.equal(processed[0].context.requestId, job.requestId);
});

test("Lambda batch handler safely rejects invalid JSON and unknown queues", async () => {
    let calls = 0;
    const processor = async () => {
        calls += 1;
    };
    const handler = createSqsBatchHandler({
        "billing-queue": processor,
        "analytics-queue": processor,
        "anomaly-queue": processor,
        "health-check-queue": processor,
        "enqueue-recovery-queue": processor,
    }, async () => undefined);
    const result = await handler({
        Records: [
            {
                messageId: "invalid-json",
                body: "not-json",
                attributes: { ApproximateReceiveCount: "1" },
                eventSourceARN: "arn:aws:sqs:ap-south-1:123:billing-queue",
            },
            createSqsRecord(
                "unknown-queue",
                "not-approved",
                createRequestCompletedJob(),
                "1",
            ),
        ],
    });

    assert.deepEqual(result, {
        batchItemFailures: [
            { itemIdentifier: "invalid-json" },
            { itemIdentifier: "unknown-queue" },
        ],
    });
    assert.equal(calls, 0);
});

test("Lambda batch handler initializes runtime once per warm environment", async () => {
    let initializationCalls = 0;
    let processingCalls = 0;
    const handler = createSqsBatchHandler(createProcessors(async () => {
        processingCalls += 1;
    }), async () => {
        initializationCalls += 1;
    });
    const job = createRequestCompletedJob();

    await handler({
        Records: [createSqsRecord("first", "billing-queue", job, "1")],
    });
    await handler({
        Records: [createSqsRecord("second", "billing-queue", job, "1")],
    });

    assert.equal(initializationCalls, 1);
    assert.equal(processingCalls, 2);
});

test("Lambda batch handler retries a failed cold-start initialization", async () => {
    let initializationCalls = 0;
    let processingCalls = 0;
    const handler = createSqsBatchHandler(createProcessors(async () => {
        processingCalls += 1;
    }), async () => {
        initializationCalls += 1;

        if (initializationCalls === 1) {
            throw new Error("temporary initialization failure");
        }
    });
    const event = {
        Records: [createSqsRecord(
            "retryable",
            "billing-queue",
            createRequestCompletedJob(),
            "1",
        )],
    };

    await assert.rejects(handler(event), /initialization failure/u);
    const result = await handler(event);

    assert.deepEqual(result, { batchItemFailures: [] });
    assert.equal(initializationCalls, 2);
    assert.equal(processingCalls, 1);
});

function createRequestCompletedJob() {
    return {
        schemaVersion: ASYNC_JOB_SCHEMA_VERSION,
        jobType: REQUEST_COMPLETED_JOB_TYPE,
        requestId: randomUUID(),
        orgId: randomUUID(),
        userId: randomUUID(),
        status: "COMPLETED",
        policyAction: "ALLOW",
        providerId: "groq",
        model: "openai/gpt-oss-20b",
        usage: {
            inputTokens: 10,
            outputTokens: 5,
            totalTokens: 15,
        },
        occurredAt: new Date().toISOString(),
    };
}

function createSqsRecord(messageId, queueName, payload, receiveCount) {
    return {
        messageId,
        body: JSON.stringify(payload),
        attributes: { ApproximateReceiveCount: receiveCount },
        eventSourceARN: `arn:aws:sqs:ap-south-1:123:${queueName}`,
    };
}

function createProcessors(processor) {
    return {
        "billing-queue": processor,
        "analytics-queue": processor,
        "anomaly-queue": processor,
        "health-check-queue": processor,
        "enqueue-recovery-queue": processor,
    };
}
