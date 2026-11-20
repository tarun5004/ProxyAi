import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

import { runtimeEnv } from "../../config/runtime-env.js";

let documentClient: DynamoDBDocumentClient | undefined;

export function getControlStateDocumentClient(): DynamoDBDocumentClient {
    if (
        runtimeEnv.CONTROL_STATE_BACKEND !== "dynamodb"
        || runtimeEnv.AWS_REGION === undefined
    ) {
        throw new Error("DynamoDB control state is not configured.");
    }

    documentClient ??= DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: runtimeEnv.AWS_REGION }),
        {
            marshallOptions: {
                removeUndefinedValues: true,
            },
        },
    );

    return documentClient;
}

export function getControlStateTableName(): string {
    if (
        runtimeEnv.CONTROL_STATE_BACKEND !== "dynamodb"
        || runtimeEnv.DYNAMODB_CONTROL_STATE_TABLE === undefined
    ) {
        throw new Error("DynamoDB control state is not configured.");
    }

    return runtimeEnv.DYNAMODB_CONTROL_STATE_TABLE;
}

export function isConditionalCheckFailed(error: unknown): boolean {
    return error instanceof Error
        && error.name === "ConditionalCheckFailedException";
}
