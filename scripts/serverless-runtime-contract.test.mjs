import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dockerfileUrl = new URL("../backend/Dockerfile", import.meta.url);
const runtimeTemplateUrl = new URL(
    "../deploy/aws/serverless/runtime.yml",
    import.meta.url,
);

test("backend image keeps separate API and worker Lambda targets", async () => {
    const dockerfile = await readFile(dockerfileUrl, "utf8");

    assert.match(dockerfile, /AS lambda-api/u);
    assert.match(dockerfile, /aws-lambda-adapter:1\.1\.0/u);
    assert.match(dockerfile, /AWS_LWA_INVOKE_MODE=response_stream/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_PATH=\/health\/live/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_HEALTHY_STATUS=200-399/u);
    assert.match(dockerfile, /AS lambda-worker/u);
    assert.match(
        dockerfile,
        /dist\/shared\/async\/sqs-lambda\.handler/u,
    );
});

test("runtime template defines bounded scale-to-zero resources", async () => {
    const template = await readFile(runtimeTemplateUrl, "utf8");

    assert.equal(count(template, "Type: AWS::Lambda::Function"), 2);
    assert.match(template, /PackageType: Image/u);
    assert.match(template, /ResponseTransferMode: STREAM/u);
    assert.match(template, /response-streaming-invocations/u);
    assert.match(template, /EndpointConfiguration:\s*\n\s*Types:\s*\n\s*- REGIONAL/u);
    assert.equal(count(template, "ReservedConcurrentExecutions: 2"), 2);
    assert.match(template, /BillingMode: PAY_PER_REQUEST/u);
    assert.match(template, /AttributeName: pk/u);
    assert.match(template, /TimeToLiveSpecification:[\s\S]*AttributeName: expiresAt/u);
    assert.match(template, /secretsmanager:\$\{RuntimeSecretId\}/u);
    assert.equal(template.includes("REDIS_URL"), false);
    assert.equal(template.includes("AWS::EC2::NatGateway"), false);
    assert.equal(template.includes("ProvisionedConcurrencyConfig"), false);
});

test("runtime roles follow the API and worker queue boundaries", async () => {
    const template = await readFile(runtimeTemplateUrl, "utf8");

    const apiRole = section(template, "ApiFunctionRole:", "WorkerFunctionRole:");
    const workerRole = section(
        template,
        "WorkerFunctionRole:",
        "ApiFunction:",
    );

    assert.match(apiRole, /sqs:SendMessage/u);
    assert.match(apiRole, /BillingQueueArn/u);
    assert.match(apiRole, /AnalyticsQueueArn/u);
    assert.equal(apiRole.includes("sqs:ReceiveMessage"), false);
    assert.match(workerRole, /sqs:ReceiveMessage/u);
    assert.match(workerRole, /sqs:DeleteMessage/u);
    assert.match(workerRole, /AnomalyQueueArn/u);
    assert.equal(workerRole.includes('Resource: "*"'), false);
});

function count(value, search) {
    return value.split(search).length - 1;
}

function section(value, start, end) {
    const startIndex = value.indexOf(start);
    const endIndex = value.indexOf(end, startIndex + start.length);

    assert.notEqual(startIndex, -1);
    assert.notEqual(endIndex, -1);

    return value.slice(startIndex, endIndex);
}
