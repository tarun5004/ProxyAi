import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

const require = createRequire(import.meta.url);
const dotenv = require("../../../backend/node_modules/dotenv");

const awsCli = process.env.AWS_CLI_PATH ?? "aws";
const profile = process.env.AWS_PROFILE ?? "proxiai-serverless";
const region = process.env.AWS_REGION ?? "ap-south-1";
const secretName = "proxiai/serverless/runtime";
const inputNames = [
    "MONGO_URI",
    "JWT_ACCESS_SECRET",
    "AUTH_RATE_LIMIT_SECRET",
    "MESSAGE_ENCRYPTION_KEYS_JSON",
    "MESSAGE_ENCRYPTION_ACTIVE_KEY_VERSION",
    "GROQ_API_KEY",
];

const environment = dotenv.parse(readFileSync("backend/.env"));
const missing = inputNames.filter((name) => !environment[name]);
if (missing.length > 0) {
    throw new Error(`Missing protected runtime inputs: ${missing.join(", ")}`);
}

const secret = Object.fromEntries(
    inputNames.map((name) => [name, environment[name]]),
);
const temporaryFile = join(tmpdir(), `proxiai-runtime-${randomUUID()}.json`);

try {
    writeFileSync(temporaryFile, JSON.stringify(secret), { mode: 0o600 });

    const common = ["--region", region, "--profile", profile];
    const exists = run([
        "secretsmanager",
        "describe-secret",
        "--secret-id",
        secretName,
        ...common,
    ], true).status === 0;

    const action = exists ? "put-secret-value" : "create-secret";
    const identifierFlag = exists ? "--secret-id" : "--name";
    run([
        "secretsmanager",
        action,
        identifierFlag,
        secretName,
        "--secret-string",
        `file://${temporaryFile}`,
        ...common,
    ]);

    process.stdout.write("Runtime secret stored without printing values.\n");
} finally {
    unlinkSync(temporaryFile);
}

function run(argumentsList, allowFailure = false) {
    const result = spawnSync(awsCli, argumentsList, {
        encoding: "utf8",
        stdio: "pipe",
    });

    if (!allowFailure && result.status !== 0) {
        throw new Error("AWS secret operation failed.");
    }
    return result;
}
