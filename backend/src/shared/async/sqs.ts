import {
    SendMessageCommand,
    SQSClient,
} from "@aws-sdk/client-sqs";

import {
    parseSqsQueueUrls,
    runtimeEnv,
    type SqsQueueName,
    type SqsQueueUrls,
} from "../../config/runtime-env.js";

export const SQS_MAX_MESSAGE_BYTES = 256 * 1_024;

export interface AsyncJobReceipt {
    readonly id: string;
    readonly transport: "sqs";
}

export interface SqsPublisher {
    publish(
        queueName: SqsQueueName,
        jobId: string,
        payload: Readonly<{ readonly jobType: string }>,
    ): Promise<AsyncJobReceipt>;
}

interface SqsCommandClient {
    send(command: SendMessageCommand): Promise<unknown>;
}

let defaultPublisher: SqsPublisher | undefined;

export function createSqsPublisher(input: {
    readonly client: SqsCommandClient;
    readonly queueUrls: SqsQueueUrls;
}): SqsPublisher {
    return Object.freeze({
        async publish(
            queueName: SqsQueueName,
            jobId: string,
            payload: Readonly<{ readonly jobType: string }>,
        ) {
            const messageBody = JSON.stringify(payload);

            if (Buffer.byteLength(messageBody, "utf8") > SQS_MAX_MESSAGE_BYTES) {
                throw new Error("Async job payload exceeds the SQS size limit.");
            }

            await input.client.send(new SendMessageCommand({
                QueueUrl: input.queueUrls[queueName],
                MessageBody: messageBody,
                MessageAttributes: {
                    jobId: {
                        DataType: "String",
                        StringValue: jobId,
                    },
                    jobType: {
                        DataType: "String",
                        StringValue: payload.jobType,
                    },
                },
            }));

            return Object.freeze({
                id: jobId,
                transport: "sqs" as const,
            });
        },
    });
}

export function getSqsPublisher(): SqsPublisher {
    if (defaultPublisher !== undefined) {
        return defaultPublisher;
    }

    const queueUrls = parseSqsQueueUrls(runtimeEnv.SQS_QUEUE_URLS_JSON);

    if (runtimeEnv.AWS_REGION === undefined || queueUrls === undefined) {
        throw new Error("SQS runtime configuration is unavailable.");
    }

    defaultPublisher = createSqsPublisher({
        client: new SQSClient({ region: runtimeEnv.AWS_REGION }),
        queueUrls,
    });
    return defaultPublisher;
}

export async function publishSqsJob(
    queueName: SqsQueueName,
    jobId: string,
    payload: Readonly<{ readonly jobType: string }>,
): Promise<AsyncJobReceipt> {
    return getSqsPublisher().publish(queueName, jobId, payload);
}
