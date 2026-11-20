import "dotenv/config";
import { z } from "zod";

export const SQS_QUEUE_NAMES = [
    "billing-queue",
    "analytics-queue",
    "anomaly-queue",
    "health-check-queue",
    "enqueue-recovery-queue",
] as const;

const sqsQueueUrlsSchema = z.strictObject(
    Object.fromEntries(
        SQS_QUEUE_NAMES.map((name) => [name, z.url()]),
    ) as Record<(typeof SQS_QUEUE_NAMES)[number], z.ZodURL>,
);

export const runtimeEnvSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    LOG_LEVEL: z
        .enum(["fatal", "error", "warn", "info", "debug", "trace"])
        .default("info"),
    MONGO_URI: z.string().trim().min(1),
    REDIS_URL: z.preprocess(
        (value) => typeof value === "string" && value.trim() === ""
            ? undefined
            : value,
        z.string().trim().min(1).optional(),
    ),
    CONTROL_STATE_BACKEND: z
        .enum(["redis", "dynamodb"])
        .default("redis"),
    ASYNC_BACKEND: z.enum(["bullmq", "sqs"]).default("bullmq"),
    AWS_REGION: z.string().trim().min(1).optional(),
    DYNAMODB_CONTROL_STATE_TABLE: z.string().trim().min(3).optional(),
    SQS_QUEUE_URLS_JSON: z.string().trim().min(1).optional(),
    GROQ_API_KEY: z.string().trim().min(1),
    GROQ_MODEL: z.string().trim().min(1),
    PROVIDER_REQUEST_TIMEOUT_MS: z.coerce
        .number()
        .int()
        .min(1_000)
        .max(120_000),
    WORKER_METRICS_PORT: z.coerce
        .number()
        .int()
        .min(1)
        .max(65_535)
        .default(9_464),
    MESSAGE_ENCRYPTION_KEYS_JSON: z.string().trim().min(1).optional(),
    MESSAGE_ENCRYPTION_ACTIVE_KEY_VERSION: z.coerce
        .number()
        .int()
        .positive()
        .safe()
        .optional(),
    COMMIT_SHA: z.preprocess(
        (value) =>
            typeof value === "string" && value.trim() === "" ? undefined : value,
        z.string().trim().min(1).optional(),
    ),
}).superRefine((value, context) => {
    const redisRequired = isRedisRuntimeRequired(value);

    if (redisRequired && value.REDIS_URL === undefined) {
        context.addIssue({
            code: "custom",
            path: ["REDIS_URL"],
            message: "Redis URL is required by the selected runtime backend.",
        });
    }

    const awsRegionRequired = value.CONTROL_STATE_BACKEND === "dynamodb"
        || value.ASYNC_BACKEND === "sqs";

    if (awsRegionRequired && value.AWS_REGION === undefined) {
        context.addIssue({
            code: "custom",
            path: ["AWS_REGION"],
            message: "AWS region is required by the selected runtime backend.",
        });
    }

    if (value.CONTROL_STATE_BACKEND === "dynamodb"
        && value.DYNAMODB_CONTROL_STATE_TABLE === undefined) {
        context.addIssue({
            code: "custom",
            path: ["DYNAMODB_CONTROL_STATE_TABLE"],
            message: "DynamoDB table is required for control state.",
        });
    }

    if (value.ASYNC_BACKEND !== "sqs") {
        return;
    }

    const queueUrls = parseSqsQueueUrls(value.SQS_QUEUE_URLS_JSON);

    if (queueUrls === undefined) {
        context.addIssue({
            code: "custom",
            path: ["SQS_QUEUE_URLS_JSON"],
            message: "All approved SQS queue URLs are required in SQS mode.",
        });
    }
});

export type SqsQueueName = (typeof SQS_QUEUE_NAMES)[number];
export type SqsQueueUrls = Readonly<Record<SqsQueueName, string>>;

export function isRedisRuntimeRequired(value: Readonly<{
    readonly CONTROL_STATE_BACKEND: "redis" | "dynamodb";
    readonly ASYNC_BACKEND: "bullmq" | "sqs";
}> = runtimeEnv): boolean {
    return value.CONTROL_STATE_BACKEND === "redis"
        || value.ASYNC_BACKEND === "bullmq";
}

export function parseSqsQueueUrls(value: string | undefined):
SqsQueueUrls | undefined {
    if (value === undefined) {
        return undefined;
    }

    try {
        const parsed = sqsQueueUrlsSchema.safeParse(JSON.parse(value));
        return parsed.success ? Object.freeze(parsed.data) : undefined;
    } catch {
        return undefined;
    }
}

export function parseEnvironment<Schema extends z.ZodType>(
    schema: Schema,
): Readonly<z.output<Schema>> {
    const result = schema.safeParse(process.env);

    if (!result.success) {
        const invalidVariables = [
            ...new Set(
                result.error.issues.map(
                    (issue) => String(issue.path[0] ?? "environment"),
                ),
            ),
        ];

        throw new Error(
            `Invalid environment configuration: ${invalidVariables.join(", ")}`,
        );
    }

    return Object.freeze(result.data);
}

export const runtimeEnv = parseEnvironment(runtimeEnvSchema);
