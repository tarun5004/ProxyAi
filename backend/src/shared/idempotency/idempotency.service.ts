import { createHmac, timingSafeEqual } from "node:crypto";

import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
    DeleteCommand,
    GetCommand,
    PutCommand,
    UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

import { env } from "../../config/env.js";
import { AppError } from "../errors/app-error.js";
import {
    getControlStateDocumentClient,
    getControlStateTableName,
    isConditionalCheckFailed,
} from "../lib/dynamodb.js";
import { redis } from "../lib/redis.js";
import {
    APPROVED_METRIC_LABEL_VALUES,
    metrics,
    requireApprovedMetricLabel,
} from "../observability/metrics.js";

const requestFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);
const idempotencyRecordSchema = z.discriminatedUnion("status", [
    z.object({
        status: z.literal("PROCESSING"),
        requestId: z.string().min(1),
        requestFingerprint: requestFingerprintSchema,
        startedAt: z.string().datetime(),
    }).strict(),
    z.object({
        status: z.literal("COMPLETED"),
        requestId: z.string().min(1),
        requestFingerprint: requestFingerprintSchema,
        completedAt: z.string().datetime(),
    }).strict(),
]);

export type IdempotencyRecord = z.infer<typeof idempotencyRecordSchema>;

const storedIdempotencyItemSchema = z.object({
    expiresAt: z.number().int().nonnegative(),
    record: idempotencyRecordSchema,
});

const RESERVE_SCRIPT = `
local inserted = redis.call("SET", KEYS[1], ARGV[1], "NX", "EX", ARGV[2])
if inserted then
    return "RESERVED"
end
return redis.call("GET", KEYS[1])
`;

const COMPLETE_SCRIPT = `
local current = redis.call("GET", KEYS[1])
if not current then
    return 0
end
local decoded, record = pcall(cjson.decode, current)
if not decoded then
    return -1
end
if record.status ~= "PROCESSING" or record.requestId ~= ARGV[1] then
    return 0
end
redis.call("SET", KEYS[1], ARGV[2], "XX", "EX", ARGV[3])
return 1
`;

const RELEASE_SCRIPT = `
local current = redis.call("GET", KEYS[1])
if not current then
    return 0
end
local decoded, record = pcall(cjson.decode, current)
if not decoded then
    return -1
end
if record.status ~= "PROCESSING" or record.requestId ~= ARGV[1] then
    return 0
end
return redis.call("DEL", KEYS[1])
`;

export interface IdempotencyStore {
    reserve(input: {
        readonly key: string;
        readonly record: IdempotencyRecord;
        readonly ttlSeconds: number;
    }): Promise<"RESERVED" | IdempotencyRecord>;
    complete(input: {
        readonly key: string;
        readonly requestId: string;
        readonly record: IdempotencyRecord;
        readonly ttlSeconds: number;
    }): Promise<boolean>;
    release(input: {
        readonly key: string;
        readonly requestId: string;
    }): Promise<boolean>;
}

export interface IdempotencyReservation {
    markProviderExecutionStarted(): void;
    markCompleted(): Promise<void>;
    releaseBeforeExecution(): Promise<void>;
}

export interface IdempotencyService {
    reserve(input: {
        readonly orgId: string;
        readonly userId: string;
        readonly clientRequestId: string;
        readonly requestId: string;
        readonly requestFingerprint: string;
    }): Promise<IdempotencyReservation>;
}

export interface IdempotencyRequestFingerprintInput {
    readonly conversationId: string;
    readonly prompt: string;
    readonly routingMode: "auto" | "manual";
    readonly providerId?: string;
}

const redisIdempotencyStore: IdempotencyStore = {
    async reserve(input) {
        const result = await redis.eval(
            RESERVE_SCRIPT,
            1,
            input.key,
            serializeRecord(input.record),
            input.ttlSeconds,
        );

        return result === "RESERVED" ? result : parseRecord(result);
    },
    async complete(input) {
        const result = await redis.eval(
            COMPLETE_SCRIPT,
            1,
            input.key,
            input.requestId,
            serializeRecord(input.record),
            input.ttlSeconds,
        );

        return Number(result) === 1;
    },
    async release(input) {
        const result = await redis.eval(
            RELEASE_SCRIPT,
            1,
            input.key,
            input.requestId,
        );

        return Number(result) === 1;
    },
};

const keySecret = Buffer.from(env.AUTH_RATE_LIMIT_SECRET, "base64url");

export function createDynamoDbIdempotencyStore(
    client: DynamoDBDocumentClient = getControlStateDocumentClient(),
    tableName: string = getControlStateTableName(),
    now: () => number = Date.now,
): IdempotencyStore {
    return {
        async reserve(input) {
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const nowSeconds = toEpochSeconds(now());
                const expiresAt = nowSeconds + input.ttlSeconds;

                try {
                    await client.send(new PutCommand({
                        TableName: tableName,
                        Item: {
                            pk: input.key,
                            recordType: "IDEMPOTENCY",
                            record: input.record,
                            expiresAt,
                        },
                        ConditionExpression:
                            "attribute_not_exists(#pk) OR #expiresAt <= :now",
                        ExpressionAttributeNames: {
                            "#pk": "pk",
                            "#expiresAt": "expiresAt",
                        },
                        ExpressionAttributeValues: {
                            ":now": nowSeconds,
                        },
                    }));

                    return "RESERVED";
                } catch (error: unknown) {
                    if (!isConditionalCheckFailed(error)) {
                        throw error;
                    }
                }

                const result = await client.send(new GetCommand({
                    TableName: tableName,
                    Key: { pk: input.key },
                    ConsistentRead: true,
                }));

                if (result.Item === undefined) {
                    continue;
                }

                const storedItem = storedIdempotencyItemSchema.parse(
                    result.Item,
                );

                // DynamoDB removes expired TTL items asynchronously.
                if (storedItem.expiresAt <= nowSeconds) {
                    continue;
                }

                return storedItem.record;
            }

            throw new Error("Idempotency reservation could not be resolved.");
        },
        async complete(input) {
            const nowSeconds = toEpochSeconds(now());

            try {
                await client.send(new UpdateCommand({
                    TableName: tableName,
                    Key: { pk: input.key },
                    UpdateExpression:
                        "SET #record = :record, #expiresAt = :expiresAt",
                    ConditionExpression:
                        "#record.#status = :processing AND "
                        + "#record.#requestId = :requestId AND "
                        + "#expiresAt > :now",
                    ExpressionAttributeNames: {
                        "#record": "record",
                        "#status": "status",
                        "#requestId": "requestId",
                        "#expiresAt": "expiresAt",
                    },
                    ExpressionAttributeValues: {
                        ":processing": "PROCESSING",
                        ":requestId": input.requestId,
                        ":record": input.record,
                        ":expiresAt": nowSeconds + input.ttlSeconds,
                        ":now": nowSeconds,
                    },
                }));

                return true;
            } catch (error: unknown) {
                if (isConditionalCheckFailed(error)) {
                    return false;
                }

                throw error;
            }
        },
        async release(input) {
            const nowSeconds = toEpochSeconds(now());

            try {
                await client.send(new DeleteCommand({
                    TableName: tableName,
                    Key: { pk: input.key },
                    ConditionExpression:
                        "#record.#status = :processing AND "
                        + "#record.#requestId = :requestId AND "
                        + "#expiresAt > :now",
                    ExpressionAttributeNames: {
                        "#record": "record",
                        "#status": "status",
                        "#requestId": "requestId",
                        "#expiresAt": "expiresAt",
                    },
                    ExpressionAttributeValues: {
                        ":processing": "PROCESSING",
                        ":requestId": input.requestId,
                        ":now": nowSeconds,
                    },
                }));

                return true;
            } catch (error: unknown) {
                if (isConditionalCheckFailed(error)) {
                    return false;
                }

                throw error;
            }
        },
    };
}

const defaultIdempotencyStore = env.CONTROL_STATE_BACKEND === "dynamodb"
    ? createDynamoDbIdempotencyStore()
    : redisIdempotencyStore;

export function createIdempotencyService(
    store: IdempotencyStore = defaultIdempotencyStore,
): IdempotencyService {
    return {
        async reserve(input) {
            const key = deriveIdempotencyKey(input);
            const requestFingerprint = requestFingerprintSchema.parse(
                input.requestFingerprint,
            );
            const processingRecord: IdempotencyRecord = {
                status: "PROCESSING",
                requestId: input.requestId,
                requestFingerprint,
                startedAt: new Date().toISOString(),
            };
            let result: "RESERVED" | IdempotencyRecord;

            try {
                result = await store.reserve({
                    key,
                    record: processingRecord,
                    ttlSeconds: env.IDEMPOTENCY_PROCESSING_TTL_SECONDS,
                });
            } catch {
                recordIdempotencyOutcome("reserve", "unavailable");
                throw idempotencyUnavailable();
            }

            if (result !== "RESERVED") {
                let record: IdempotencyRecord;

                try {
                    record = idempotencyRecordSchema.parse(result);
                } catch {
                    recordIdempotencyOutcome("reserve", "unavailable");
                    throw idempotencyUnavailable();
                }

                if (
                    !requestFingerprintsMatch(
                        record.requestFingerprint,
                        requestFingerprint,
                    )
                ) {
                    recordIdempotencyOutcome(
                        "reserve",
                        "fingerprint_mismatch",
                    );
                    throw new AppError(
                        409,
                        "DUPLICATE_REQUEST",
                        "This client request ID is already associated with another request.",
                    );
                }

                if (record.status === "PROCESSING") {
                    recordIdempotencyOutcome(
                        "reserve",
                        "processing_duplicate",
                    );
                    throw new AppError(
                        409,
                        "REQUEST_IN_PROGRESS",
                        "This request is already processing.",
                    );
                }

                recordIdempotencyOutcome(
                    "reserve",
                    "completed_duplicate",
                );
                throw new AppError(
                    409,
                    "DUPLICATE_REQUEST",
                    "This request has already completed.",
                );
            }

            recordIdempotencyOutcome("reserve", "reserved");

            return createReservation(
                store,
                key,
                input.requestId,
                requestFingerprint,
            );
        },
    };
}

export const idempotencyService = createIdempotencyService();

export function createIdempotencyRequestFingerprint(
    input: IdempotencyRequestFingerprintInput,
): string {
    const promptFingerprint = createOpaqueHmac(
        "chat:idempotency:prompt",
        input.prompt,
    );
    const canonicalRequest = JSON.stringify([
        "v1",
        input.conversationId,
        input.routingMode,
        input.providerId ?? null,
        promptFingerprint,
    ]);

    return createOpaqueHmac(
        "chat:idempotency:request",
        canonicalRequest,
    );
}

function createReservation(
    store: IdempotencyStore,
    key: string,
    requestId: string,
    requestFingerprint: string,
): IdempotencyReservation {
    let providerExecutionStarted = false;

    return {
        markProviderExecutionStarted() {
            providerExecutionStarted = true;
        },
        async markCompleted() {
            const completedRecord: IdempotencyRecord = {
                status: "COMPLETED",
                requestId,
                requestFingerprint,
                completedAt: new Date().toISOString(),
            };

            try {
                const completed = await store.complete({
                    key,
                    requestId,
                    record: completedRecord,
                    ttlSeconds: env.IDEMPOTENCY_COMPLETED_TTL_SECONDS,
                });

                if (!completed) {
                    throw idempotencyUnavailable();
                }
            } catch {
                recordIdempotencyOutcome(
                    "mark_completed",
                    "unavailable",
                );
                throw idempotencyUnavailable();
            }

            recordIdempotencyOutcome("mark_completed", "completed");
        },
        async releaseBeforeExecution() {
            if (providerExecutionStarted) {
                recordIdempotencyOutcome(
                    "release_before_execution",
                    "release_refused_after_provider_start",
                );
                throw idempotencyUnavailable();
            }

            try {
                const released = await store.release({ key, requestId });

                if (!released) {
                    throw idempotencyUnavailable();
                }
            } catch {
                recordIdempotencyOutcome(
                    "release_before_execution",
                    "unavailable",
                );
                throw idempotencyUnavailable();
            }

            recordIdempotencyOutcome(
                "release_before_execution",
                "released",
            );
        },
    };
}

function deriveIdempotencyKey(input: {
    readonly orgId: string;
    readonly userId: string;
    readonly clientRequestId: string;
}): string {
    const digest = createHmac("sha256", keySecret)
        .update("chat:idempotency")
        .update("\0")
        .update([
            input.orgId,
            input.userId,
            input.clientRequestId,
        ].join("\0"))
        .digest("hex");

    return `chat:idempotency:${digest}`;
}

function createOpaqueHmac(domain: string, value: string): string {
    return createHmac("sha256", keySecret)
        .update(domain)
        .update("\0")
        .update(value, "utf8")
        .digest("hex");
}

function requestFingerprintsMatch(left: string, right: string): boolean {
    return timingSafeEqual(
        Buffer.from(left, "hex"),
        Buffer.from(right, "hex"),
    );
}

function serializeRecord(record: IdempotencyRecord): string {
    return JSON.stringify(idempotencyRecordSchema.parse(record));
}

function parseRecord(value: unknown): IdempotencyRecord {
    if (typeof value !== "string") {
        throw idempotencyUnavailable();
    }

    try {
        return idempotencyRecordSchema.parse(JSON.parse(value));
    } catch {
        throw idempotencyUnavailable();
    }
}

function toEpochSeconds(milliseconds: number): number {
    return Math.floor(milliseconds / 1_000);
}

function idempotencyUnavailable(): AppError {
    return new AppError(
        503,
        "IDEMPOTENCY_UNAVAILABLE",
        "Request deduplication is temporarily unavailable.",
    );
}

function recordIdempotencyOutcome(
    operation: (typeof APPROVED_METRIC_LABEL_VALUES.idempotencyOperations)[number],
    outcome: (typeof APPROVED_METRIC_LABEL_VALUES.idempotencyOutcomes)[number],
): void {
    metrics.idempotencyOperationsTotal.inc({
        operation: requireApprovedMetricLabel(
            "idempotency operation",
            operation,
            APPROVED_METRIC_LABEL_VALUES.idempotencyOperations,
        ),
        outcome: requireApprovedMetricLabel(
            "idempotency outcome",
            outcome,
            APPROVED_METRIC_LABEL_VALUES.idempotencyOutcomes,
        ),
    });
}
