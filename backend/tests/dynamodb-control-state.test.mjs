import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { applyAuthTestEnvironment } from "./helpers/test-env.mjs";

applyAuthTestEnvironment();
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "fatal";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
process.env.MONGO_URI ??= "mongodb://127.0.0.1:27017/proxiai_test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";

const [{ AppError }, idempotencyModule] = await Promise.all([
    import("../dist/shared/errors/app-error.js"),
    import("../dist/shared/idempotency/idempotency.service.js"),
]);
const providerHealthModule = await import(
    "../dist/features/providers/provider-health.store.js"
);

const rateLimitModule = await import(
    "../dist/shared/control-state/rate-limit.store.js"
).catch(() => ({}));

const {
    createDynamoDbIdempotencyStore,
    createIdempotencyRequestFingerprint,
    createIdempotencyService,
} = idempotencyModule;

const NOW_MS = Date.parse("2026-11-20T10:00:00.000Z");
const NOW_SECONDS = Math.floor(NOW_MS / 1_000);

test("DynamoDB provider health writes and reads bounded TTL state", async () => {
    const client = createFakeDynamoClient();
    const store = providerHealthModule.createDynamoDbProviderHealthStore(
        client,
        "proxiai-control-state",
        () => NOW_MS,
    );
    const record = {
        state: "HEALTHY",
        checkedAt: "2026-11-20T10:00:00.000Z",
    };

    await providerHealthModule.writeProviderHealth("groq", record, store);

    assert.deepEqual(client.items(), [{
        pk: "health:groq",
        recordType: "PROVIDER_HEALTH",
        record,
        expiresAt: NOW_SECONDS + 120,
    }]);
    assert.deepEqual(
        await providerHealthModule.readProviderHealth("groq", store),
        record,
    );
});

test("DynamoDB provider health treats expired physical state as UNKNOWN", async () => {
    const client = createFakeDynamoClient();
    const store = providerHealthModule.createDynamoDbProviderHealthStore(
        client,
        "proxiai-control-state",
        () => NOW_MS,
    );

    await providerHealthModule.writeProviderHealth("groq", {
        state: "UNHEALTHY",
        checkedAt: "2026-11-20T10:00:00.000Z",
    }, store);
    client.expireAll(NOW_SECONDS - 1);

    assert.deepEqual(
        await providerHealthModule.readProviderHealth("groq", store),
        { state: "UNKNOWN" },
    );
});

test("DynamoDB provider-health write failures remain visible to the worker", async () => {
    const failure = new Error("SENTINEL_PROVIDER_HEALTH_WRITE_FAILURE");
    const store = providerHealthModule.createDynamoDbProviderHealthStore(
        createFakeDynamoClient({ failure }),
        "proxiai-control-state",
        () => NOW_MS,
    );

    await assert.rejects(
        providerHealthModule.writeProviderHealth("groq", {
            state: "HEALTHY",
            checkedAt: "2026-11-20T10:00:00.000Z",
        }, store),
        failure,
    );
});

test("DynamoDB rate limit increments an active window", async () => {
    const client = createFakeDynamoClient();
    const store = rateLimitModule.createDynamoDbRateLimitStore(
        client,
        "proxiai-control-state",
        () => NOW_MS,
    );

    const first = await store.increment("rate:test", 60_000);
    const second = await store.increment("rate:test", 60_000);

    assert.deepEqual(first, { count: 1, retryAfterMs: 60_000 });
    assert.deepEqual(second, { count: 2, retryAfterMs: 60_000 });
    assert.deepEqual(client.items(), [{
        pk: "rate:test",
        recordType: "RATE_LIMIT",
        count: 2,
        windowEndsAtMs: NOW_MS + 60_000,
        expiresAt: NOW_SECONDS + 60,
    }]);
});

test("DynamoDB rate limit resets an expired physical item", async () => {
    const client = createFakeDynamoClient();
    const store = rateLimitModule.createDynamoDbRateLimitStore(
        client,
        "proxiai-control-state",
        () => NOW_MS,
    );

    await store.increment("rate:test", 60_000);
    client.expireAll(NOW_SECONDS - 1);

    const reset = await store.increment("rate:test", 60_000);

    assert.deepEqual(reset, { count: 1, retryAfterMs: 60_000 });
});

test("DynamoDB idempotency admits one winner and completes with canonical TTLs", async () => {
    const client = createFakeDynamoClient();
    const store = createDynamoDbIdempotencyStore(
        client,
        "proxiai-control-state",
        () => NOW_MS,
    );
    const service = createIdempotencyService(store);
    const rawPrompt = "SENTINEL_PROMPT_ada@example.com";
    const scope = createIdempotencyScope(rawPrompt);
    const attempts = await Promise.all(
        Array.from({ length: 10 }, async () => {
            try {
                return {
                    reservation: await service.reserve({
                        ...scope,
                        requestId: randomUUID(),
                    }),
                    status: "reserved",
                };
            } catch (error) {
                return { error, status: "rejected" };
            }
        }),
    );
    const winners = attempts.filter((attempt) => attempt.status === "reserved");
    const rejected = attempts.filter((attempt) => attempt.status === "rejected");

    assert.equal(winners.length, 1);
    assert.equal(rejected.length, 9);
    assert.equal(
        rejected.every((attempt) =>
            attempt.error instanceof AppError
            && attempt.error.code === "REQUEST_IN_PROGRESS"
        ),
        true,
    );

    const [processingItem] = client.items();

    assert.match(processingItem.pk, /^chat:idempotency:[0-9a-f]{64}$/);
    assert.equal(processingItem.record.status, "PROCESSING");
    assert.equal(processingItem.expiresAt, NOW_SECONDS + 300);
    assert.equal(JSON.stringify(processingItem).includes(rawPrompt), false);
    assert.equal(
        [scope.orgId, scope.userId, scope.clientRequestId].some(
            (identifier) => JSON.stringify(processingItem).includes(identifier),
        ),
        false,
    );

    await winners[0].reservation.markCompleted();

    const [completedItem] = client.items();

    assert.equal(completedItem.record.status, "COMPLETED");
    assert.equal(completedItem.expiresAt, NOW_SECONDS + 3_600);
    await assert.rejects(
        service.reserve({
            ...scope,
            requestId: randomUUID(),
        }),
        hasAppError("DUPLICATE_REQUEST", 409),
    );
});

test("DynamoDB idempotency treats an expired physical item as absent", async () => {
    const client = createFakeDynamoClient();
    const service = createIdempotencyService(
        createDynamoDbIdempotencyStore(
            client,
            "proxiai-control-state",
            () => NOW_MS,
        ),
    );
    const scope = createIdempotencyScope("First request");
    const first = await service.reserve({
        ...scope,
        requestId: randomUUID(),
    });

    first.markProviderExecutionStarted();
    client.expireAll(NOW_SECONDS - 1);

    const retry = await service.reserve({
        ...scope,
        requestId: randomUUID(),
    });

    await retry.releaseBeforeExecution();
    assert.equal(client.items().length, 0);
});

test("DynamoDB idempotency keeps organisation and user scopes isolated", async () => {
    const client = createFakeDynamoClient();
    const service = createIdempotencyService(
        createDynamoDbIdempotencyStore(
            client,
            "proxiai-control-state",
            () => NOW_MS,
        ),
    );
    const clientRequestId = randomUUID();
    const scopes = [
        createIdempotencyScope("Safe request", { clientRequestId }),
        createIdempotencyScope("Safe request", { clientRequestId }),
        createIdempotencyScope("Safe request", { clientRequestId }),
    ];
    scopes[1].orgId = scopes[0].orgId;

    const reservations = await Promise.all(
        scopes.map((scope) => service.reserve({
            ...scope,
            requestId: randomUUID(),
        })),
    );

    assert.equal(new Set(client.items().map((item) => item.pk)).size, 3);
    await Promise.all(
        reservations.map((reservation) =>
            reservation.releaseBeforeExecution()
        ),
    );
});

test("DynamoDB idempotency failures remain fail closed and hide SDK details", async () => {
    const client = createFakeDynamoClient({
        failure: new Error("SENTINEL_DYNAMODB_FAILURE"),
    });
    const service = createIdempotencyService(
        createDynamoDbIdempotencyStore(
            client,
            "proxiai-control-state",
            () => NOW_MS,
        ),
    );

    await assert.rejects(
        service.reserve({
            ...createIdempotencyScope("Safe request"),
            requestId: randomUUID(),
        }),
        (error) => error instanceof AppError
            && error.statusCode === 503
            && error.code === "IDEMPOTENCY_UNAVAILABLE"
            && !error.message.includes("SENTINEL_DYNAMODB_FAILURE"),
    );
});

function createIdempotencyScope(prompt, overrides = {}) {
    return {
        orgId: randomUUID(),
        userId: randomUUID(),
        clientRequestId: randomUUID(),
        requestFingerprint: createIdempotencyRequestFingerprint({
            conversationId: randomUUID(),
            prompt,
            providerId: "groq",
            routingMode: "manual",
        }),
        ...overrides,
    };
}

function createFakeDynamoClient({ failure } = {}) {
    const records = new Map();

    return {
        async send(command) {
            if (failure !== undefined) {
                throw failure;
            }

            const input = command.input;
            const commandName = command.constructor.name;
            const key = input.Item?.pk ?? input.Key?.pk;
            const current = records.get(key);
            const values = input.ExpressionAttributeValues ?? {};

            if (commandName === "PutCommand") {
                if (
                    current !== undefined
                    && current.expiresAt > values[":now"]
                ) {
                    throw conditionalCheckFailed();
                }

                records.set(key, structuredClone(input.Item));
                return {};
            }

            if (commandName === "GetCommand") {
                return {
                    Item: current === undefined
                        ? undefined
                        : structuredClone(current),
                };
            }

            if (commandName === "UpdateCommand") {
                if (input.UpdateExpression.includes("#count")) {
                    if (
                        current !== undefined
                        && current.expiresAt <= values[":now"]
                    ) {
                        throw conditionalCheckFailed();
                    }

                    const updated = current ?? {
                        pk: key,
                        recordType: values[":recordType"],
                    };

                    updated.count = (updated.count ?? values[":zero"])
                        + values[":one"];
                    updated.windowEndsAtMs ??= values[":windowEndsAtMs"];
                    updated.expiresAt ??= values[":expiresAt"];
                    records.set(key, updated);

                    return { Attributes: structuredClone(updated) };
                }

                if (
                    current?.record?.status !== "PROCESSING"
                    || current.record.requestId !== values[":requestId"]
                    || current.expiresAt <= values[":now"]
                ) {
                    throw conditionalCheckFailed();
                }

                current.record = structuredClone(values[":record"]);
                current.expiresAt = values[":expiresAt"];
                return {};
            }

            if (commandName === "DeleteCommand") {
                if (
                    current?.record?.status !== "PROCESSING"
                    || current.record.requestId !== values[":requestId"]
                    || current.expiresAt <= values[":now"]
                ) {
                    throw conditionalCheckFailed();
                }

                records.delete(key);
                return {};
            }

            throw new Error(`Unsupported command: ${commandName}`);
        },
        expireAll(expiresAt) {
            for (const item of records.values()) {
                item.expiresAt = expiresAt;
            }
        },
        items() {
            return [...records.values()].map((item) => structuredClone(item));
        },
    };
}

function conditionalCheckFailed() {
    const error = new Error("Conditional request failed");
    error.name = "ConditionalCheckFailedException";
    return error;
}

function hasAppError(code, statusCode) {
    return (error) => error instanceof AppError
        && error.code === code
        && error.statusCode === statusCode;
}
