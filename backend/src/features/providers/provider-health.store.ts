import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

import { runtimeEnv } from "../../config/runtime-env.js";
import {
    getControlStateDocumentClient,
    getControlStateTableName,
} from "../../shared/lib/dynamodb.js";
import { logger } from "../../shared/lib/logger.js";
import { redis } from "../../shared/lib/redis.js";
import { recordProviderHealthState } from "./provider-metrics.js";
import type {
    ProviderHealthStatus,
    ProviderId,
} from "./provider.types.js";

export const PROVIDER_HEALTH_TTL_SECONDS = 120;
export const PROVIDER_HEALTH_STATES = [
    "HEALTHY",
    "UNHEALTHY",
    "UNKNOWN",
] as const;

export type ProviderHealthState =
    (typeof PROVIDER_HEALTH_STATES)[number];

export interface ProviderHealthRecord {
    readonly state: ProviderHealthState;
    readonly checkedAt?: string;
}

export interface ProviderHealthStore {
    read(key: string): Promise<unknown | null>;
    write(
        key: string,
        value: Required<ProviderHealthRecord>,
        ttlSeconds: number,
    ): Promise<void>;
}

const storedProviderHealthSchema = z.strictObject({
    state: z.enum(PROVIDER_HEALTH_STATES),
    checkedAt: z.string().datetime(),
});
const dynamoProviderHealthItemSchema = z.object({
    expiresAt: z.number().int().nonnegative(),
    record: z.unknown(),
});

const redisProviderHealthStore: ProviderHealthStore = {
    async read(key) {
        const storedValue = await redis.get(key);

        return storedValue === null
            ? null
            : JSON.parse(storedValue) as unknown;
    },
    async write(key, value, ttlSeconds) {
        await redis.set(
            key,
            JSON.stringify(value),
            "EX",
            ttlSeconds,
        );
    },
};

export function createDynamoDbProviderHealthStore(
    client: DynamoDBDocumentClient = getControlStateDocumentClient(),
    tableName: string = getControlStateTableName(),
    now: () => number = Date.now,
): ProviderHealthStore {
    return {
        async read(key) {
            const result = await client.send(new GetCommand({
                TableName: tableName,
                Key: { pk: key },
                ConsistentRead: true,
            }));

            if (result.Item === undefined) {
                return null;
            }

            const item = dynamoProviderHealthItemSchema.parse(result.Item);
            const nowSeconds = Math.floor(now() / 1_000);

            return item.expiresAt <= nowSeconds ? null : item.record;
        },
        async write(key, value, ttlSeconds) {
            const nowSeconds = Math.floor(now() / 1_000);

            await client.send(new PutCommand({
                TableName: tableName,
                Item: {
                    pk: key,
                    recordType: "PROVIDER_HEALTH",
                    record: value,
                    expiresAt: nowSeconds + ttlSeconds,
                },
            }));
        },
    };
}

const defaultProviderHealthStore =
    runtimeEnv.CONTROL_STATE_BACKEND === "dynamodb"
        ? createDynamoDbProviderHealthStore()
        : redisProviderHealthStore;

export function createProviderHealthKey(providerId: ProviderId): string {
    return `health:${providerId}`;
}

export function mapProviderHealthStatus(
    status: ProviderHealthStatus,
): ProviderHealthState {
    switch (status) {
        case "healthy":
            return "HEALTHY";
        case "degraded":
            return "UNKNOWN";
        case "unhealthy":
            return "UNHEALTHY";
    }
}

export async function writeProviderHealth(
    providerId: ProviderId,
    record: Required<ProviderHealthRecord>,
    store: ProviderHealthStore = defaultProviderHealthStore,
): Promise<void> {
    await store.write(
        createProviderHealthKey(providerId),
        record,
        PROVIDER_HEALTH_TTL_SECONDS,
    );
    recordProviderHealthState(providerId, record.state);
}

export async function readProviderHealth(
    providerId: ProviderId,
    store: ProviderHealthStore = defaultProviderHealthStore,
): Promise<ProviderHealthRecord> {
    let storedValue: unknown | null;

    try {
        storedValue = await store.read(createProviderHealthKey(providerId));
    } catch {
        logger.warn(
            {
                event: "provider.health.read_failed",
                providerId,
            },
            "Provider health state unavailable",
        );

        return projectHealthState(providerId, "UNKNOWN");
    }

    if (storedValue === null) {
        return projectHealthState(providerId, "UNKNOWN");
    }

    try {
        const result = storedProviderHealthSchema.safeParse(storedValue);

        if (!result.success) {
            return projectHealthState(providerId, "UNKNOWN");
        }

        recordProviderHealthState(providerId, result.data.state);
        return Object.freeze(result.data);
    } catch {
        return projectHealthState(providerId, "UNKNOWN");
    }
}

function projectHealthState(
    providerId: ProviderId,
    state: ProviderHealthState,
): ProviderHealthRecord {
    recordProviderHealthState(providerId, state);
    return Object.freeze({ state });
}
