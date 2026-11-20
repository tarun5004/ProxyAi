import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

import { runtimeEnv } from "../../config/runtime-env.js";
import {
    getControlStateDocumentClient,
    getControlStateTableName,
    isConditionalCheckFailed,
} from "../lib/dynamodb.js";
import { redis } from "../lib/redis.js";

export interface RateLimitResult {
    readonly count: number;
    readonly retryAfterMs: number;
}

export interface RateLimitStore {
    increment(key: string, windowMs: number): Promise<RateLimitResult>;
}

const redisRateLimitResultSchema = z.tuple([
    z.coerce.number().int().min(1),
    z.coerce.number().int(),
]);
const dynamoRateLimitItemSchema = z.object({
    count: z.number().int().min(1),
    expiresAt: z.number().int().nonnegative(),
    windowEndsAtMs: z.number().int().nonnegative(),
});
const INCREMENT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
    redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
return { count, ttl }
`;

export function createRedisRateLimitStore(): RateLimitStore {
    return {
        async increment(key, windowMs) {
            const [count, retryAfterMs] = redisRateLimitResultSchema.parse(
                await redis.eval(
                    INCREMENT_SCRIPT,
                    1,
                    key,
                    windowMs,
                ),
            );

            return { count, retryAfterMs };
        },
    };
}

export function createDynamoDbRateLimitStore(
    client: DynamoDBDocumentClient = getControlStateDocumentClient(),
    tableName: string = getControlStateTableName(),
    now: () => number = Date.now,
): RateLimitStore {
    return {
        async increment(key, windowMs) {
            for (let attempt = 0; attempt < 3; attempt += 1) {
                const nowMs = now();
                const nowSeconds = Math.floor(nowMs / 1_000);
                const windowEndsAtMs = nowMs + windowMs;
                const expiresAt = Math.ceil(windowEndsAtMs / 1_000);

                try {
                    const updated = await client.send(new UpdateCommand({
                        TableName: tableName,
                        Key: { pk: key },
                        UpdateExpression:
                            "SET #recordType = if_not_exists(#recordType, :recordType), "
                            + "#count = if_not_exists(#count, :zero) + :one, "
                            + "#windowEndsAtMs = if_not_exists(#windowEndsAtMs, :windowEndsAtMs), "
                            + "#expiresAt = if_not_exists(#expiresAt, :expiresAt)",
                        ConditionExpression:
                            "attribute_not_exists(#expiresAt) OR #expiresAt > :now",
                        ExpressionAttributeNames: {
                            "#recordType": "recordType",
                            "#count": "count",
                            "#windowEndsAtMs": "windowEndsAtMs",
                            "#expiresAt": "expiresAt",
                        },
                        ExpressionAttributeValues: {
                            ":recordType": "RATE_LIMIT",
                            ":zero": 0,
                            ":one": 1,
                            ":windowEndsAtMs": windowEndsAtMs,
                            ":expiresAt": expiresAt,
                            ":now": nowSeconds,
                        },
                        ReturnValues: "ALL_NEW",
                    }));

                    return projectRateLimitResult(updated.Attributes, nowMs);
                } catch (error: unknown) {
                    if (!isConditionalCheckFailed(error)) {
                        throw error;
                    }
                }

                try {
                    await client.send(new PutCommand({
                        TableName: tableName,
                        Item: {
                            pk: key,
                            recordType: "RATE_LIMIT",
                            count: 1,
                            windowEndsAtMs,
                            expiresAt,
                        },
                        ConditionExpression: "#expiresAt <= :now",
                        ExpressionAttributeNames: {
                            "#expiresAt": "expiresAt",
                        },
                        ExpressionAttributeValues: {
                            ":now": nowSeconds,
                        },
                    }));

                    return { count: 1, retryAfterMs: windowMs };
                } catch (error: unknown) {
                    if (!isConditionalCheckFailed(error)) {
                        throw error;
                    }
                }
            }

            throw new Error("Rate-limit update could not be resolved.");
        },
    };
}

export const rateLimitStore = runtimeEnv.CONTROL_STATE_BACKEND === "dynamodb"
    ? createDynamoDbRateLimitStore()
    : createRedisRateLimitStore();

function projectRateLimitResult(
    value: unknown,
    nowMs: number,
): RateLimitResult {
    const item = dynamoRateLimitItemSchema.parse(value);

    return {
        count: item.count,
        retryAfterMs: Math.max(1, item.windowEndsAtMs - nowMs),
    };
}
