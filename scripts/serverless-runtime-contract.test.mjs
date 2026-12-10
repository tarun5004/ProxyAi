import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dockerfileUrl = new URL("../backend/Dockerfile", import.meta.url);
const runtimeTemplateUrl = new URL(
    "../deploy/aws/serverless/runtime.yml",
    import.meta.url,
);
const frontendDockerfileUrl = new URL(
    "../frontend/Dockerfile",
    import.meta.url,
);
const frontendTemplateUrl = new URL(
    "../deploy/aws/serverless/frontend.yml",
    import.meta.url,
);
const assistantDockerfileUrl = new URL(
    "../assistant/Dockerfile",
    import.meta.url,
);
const assistantTemplateUrl = new URL(
    "../deploy/aws/serverless/assistant.yml",
    import.meta.url,
);
const costProfileUrl = new URL(
    "../deploy/aws/serverless/cost-profile.json",
    import.meta.url,
);
const registryTemplateUrl = new URL(
    "../deploy/aws/registry.yml",
    import.meta.url,
);
const ciWorkflowUrl = new URL(
    "../.github/workflows/ci.yml",
    import.meta.url,
);
const deployWorkflowUrl = new URL(
    "../.github/workflows/deploy.yml",
    import.meta.url,
);

test("backend image keeps separate API and worker Lambda targets", async () => {
    const dockerfile = await readFile(dockerfileUrl, "utf8");

    assert.match(dockerfile, /AS lambda-api/u);
    assert.match(dockerfile, /aws-lambda-adapter:1\.1\.0/u);
    assert.match(dockerfile, /AWS_LWA_INVOKE_MODE=response_stream/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_PATH=\/health\/ready/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_HEALTHY_STATUS=200-399/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_TIMEOUT_SECONDS=30/u);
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
    assert.match(template, /ApiReservedConcurrency:/u);
    assert.match(template, /WorkerReservedConcurrency:/u);
    assert.equal(count(template, "ReservedConcurrentExecutions: !If"), 2);
    assert.match(template, /BillingMode: PAY_PER_REQUEST/u);
    assert.match(template, /AttributeName: pk/u);
    assert.match(template, /TimeToLiveSpecification:[\s\S]*AttributeName: expiresAt/u);
    assert.match(template, /secretsmanager:\$\{RuntimeSecretId\}/u);
    assert.match(template, /PublicAdminDemoEnabled:[\s\S]*AllowedValues:[\s\S]*- "false"[\s\S]*- "true"/u);
    assert.match(template, /PUBLIC_ADMIN_DEMO_ENABLED: !Ref PublicAdminDemoEnabled/u);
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

test("frontend image keeps Docker and request-driven Lambda targets", async () => {
    const dockerfile = await readFile(frontendDockerfileUrl, "utf8");

    assert.match(dockerfile, /AS lambda-frontend/u);
    assert.match(dockerfile, /aws-lambda-adapter:1\.1\.0/u);
    assert.match(dockerfile, /AWS_LWA_PORT=3000/u);
    assert.match(dockerfile, /AWS_LWA_READINESS_CHECK_PATH=\/healthz/u);
    assert.doesNotMatch(dockerfile, /demo_admin_password|NEXT_PUBLIC_DEMO_ADMIN_PASSWORD/u);
    assert.match(dockerfile, /AS runtime/u);
});

test("frontend template keeps landing static and app compute request-driven", async () => {
    const template = await readFile(frontendTemplateUrl, "utf8");

    assert.equal(countMatches(template, /^\s*Type: AWS::S3::Bucket\s*$/gmu), 1);
    assert.equal(count(template, "Type: AWS::CloudFront::Distribution"), 2);
    assert.equal(count(template, "Type: AWS::Lambda::Function"), 1);
    assert.match(template, /PackageType: Image/u);
    assert.match(template, /FrontendReservedConcurrency:/u);
    assert.match(template, /UseFrontendReservedConcurrency:/u);
    assert.match(template, /ReservedConcurrentExecutions: !If/u);
    assert.match(template, /AuthType: AWS_IAM/u);
    assert.match(template, /InvokeMode: RESPONSE_STREAM/u);
    assert.match(template, /OriginAccessControlOriginType: s3/u);
    assert.match(template, /OriginAccessControlOriginType: lambda/u);
    assert.match(template, /NoncurrentVersionExpiration:/u);
    assert.match(template, /PathPattern: "\/api\/\*"/u);
    assert.match(template, /PathPattern: "\/health\/\*"/u);
    assert.match(template, /PathPattern: "\/assistant\/\*"/u);
    assert.equal(template.includes("AWS::EC2::NatGateway"), false);
    assert.equal(template.includes("AWS::ElasticLoadBalancingV2::LoadBalancer"), false);
});

test("assistant image packages its embedding model for offline Lambda startup", async () => {
    const dockerfile = await readFile(assistantDockerfileUrl, "utf8");

    assert.match(dockerfile, /public\.ecr\.aws\/lambda\/python:3\.12/u);
    assert.match(dockerfile, /FASTEMBED_CACHE_PATH/u);
    assert.match(dockerfile, /local_files_only=True/u);
    assert.match(dockerfile, /proxiai_assistant\.app\.handler/u);
});

test("assistant template keeps public AI bounded and request-driven", async () => {
    const template = await readFile(assistantTemplateUrl, "utf8");

    assert.equal(count(template, "Type: AWS::Lambda::Function"), 1);
    assert.match(template, /PackageType: Image/u);
    assert.match(template, /MemorySize: 1024/u);
    assert.match(template, /AssistantReservedConcurrency:/u);
    assert.match(template, /ReservedConcurrentExecutions: !If/u);
    assert.match(template, /BillingMode: PAY_PER_REQUEST/u);
    assert.match(template, /TimeToLiveSpecification:[\s\S]*AttributeName: expiresAt/u);
    assert.match(template, /ASSISTANT_DAILY_LIMIT: "200"/u);
    assert.match(template, /COMMIT_SHA: !Ref CommitSha/u);
    assert.match(template, /ThrottlingBurstLimit: 2/u);
    assert.match(template, /ThrottlingRateLimit: 1/u);
    assert.match(template, /secretsmanager:\$\{RuntimeSecretId\}/u);
    assert.equal(template.includes("MONGO_URI"), false);
    assert.equal(template.includes("AWS::EC2::NatGateway"), false);
});

test("cost profile includes bounded request-driven frontend compute", async () => {
    const profile = JSON.parse(await readFile(costProfileUrl, "utf8"));
    const frontendCompute = profile.lineItems.find(
        (lineItem) => lineItem.name === "lambda-frontend-gb-seconds",
    );

    assert.deepEqual(frontendCompute, {
        name: "lambda-frontend-gb-seconds",
        monthlyQuantity: 500,
        unitCostUsd: 0.0000166667,
    });
});

test("registry keeps frontend, backend, and assistant images immutable", async () => {
    const template = await readFile(registryTemplateUrl, "utf8");

    assert.equal(count(template, "Type: AWS::ECR::Repository"), 3);
    assert.equal(count(template, "ImageTagMutability: IMMUTABLE"), 3);
    assert.match(template, /AssistantRepositoryUri:/u);
    assert.match(template, /tagPatternList/u);
    assert.match(template, /"api-"/u);
    assert.match(template, /"worker-"/u);
    assert.match(template, /countType": "imageCountMoreThan"/u);
});

test("CI builds every image target that the serverless release deploys", async () => {
    const workflow = await readFile(ciWorkflowUrl, "utf8");

    assert.match(workflow, /--target lambda-api/u);
    assert.match(workflow, /--target lambda-worker/u);
    assert.match(workflow, /--target lambda-frontend/u);
    assert.doesNotMatch(workflow, /--secret id=demo_admin_password/u);
});

test("deployment aligns CORS with CloudFront and verifies the real demo paths", async () => {
    const workflow = await readFile(deployWorkflowUrl, "utf8");

    assert.match(workflow, /app_url="\$\(output "\$AWS_FRONTEND_STACK" AppUrl\)"/u);
    assert.match(workflow, /FrontendOrigin="\$app_url"/u);
    assert.match(workflow, /\/assistant\/query/u);
    assert.match(workflow, /\/api\/v1\/auth\/demo-admin/u);
    assert.match(workflow, /\/api\/v1\/auth\/me/u);
    assert.match(workflow, /\/api\/v1\/admin\/retention/u);
    assert.match(workflow, /PUBLIC_DEMO_READ_ONLY/u);
    assert.match(workflow, /proxiai_refresh/u);
});

function count(value, search) {
    return value.split(search).length - 1;
}

function countMatches(value, pattern) {
    return [...value.matchAll(pattern)].length;
}

function section(value, start, end) {
    const startIndex = value.indexOf(start);
    const endIndex = value.indexOf(end, startIndex + start.length);

    assert.notEqual(startIndex, -1);
    assert.notEqual(endIndex, -1);

    return value.slice(startIndex, endIndex);
}
