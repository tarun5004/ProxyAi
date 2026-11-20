import "dotenv/config";
import { z } from "zod";

export const runtimeEnvSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    LOG_LEVEL: z
        .enum(["fatal", "error", "warn", "info", "debug", "trace"])
        .default("info"),
    MONGO_URI: z.string().trim().min(1),
    REDIS_URL: z.string().trim().min(1),
    CONTROL_STATE_BACKEND: z
        .enum(["redis", "dynamodb"])
        .default("redis"),
    AWS_REGION: z.string().trim().min(1).optional(),
    DYNAMODB_CONTROL_STATE_TABLE: z.string().trim().min(3).optional(),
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
    if (value.CONTROL_STATE_BACKEND !== "dynamodb") {
        return;
    }

    if (value.AWS_REGION === undefined) {
        context.addIssue({
            code: "custom",
            path: ["AWS_REGION"],
            message: "AWS region is required for DynamoDB control state.",
        });
    }

    if (value.DYNAMODB_CONTROL_STATE_TABLE === undefined) {
        context.addIssue({
            code: "custom",
            path: ["DYNAMODB_CONTROL_STATE_TABLE"],
            message: "DynamoDB table is required for control state.",
        });
    }
});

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
