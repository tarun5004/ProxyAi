# ProxiAI Lambda API Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use
> `superpowers:executing-plans` to implement this plan task by task.

**Goal:** Package the existing Express API and SQS consumers as scale-to-zero
Lambda container images without changing authentication, tenant isolation,
encryption, or SSE behavior.

**Architecture:** Keep one application codebase. The API image uses AWS Lambda
Web Adapter in response-streaming mode. The worker image exposes the existing
SQS handler. CloudFormation creates the DynamoDB control-state table, Lambda
roles/functions, REST API streaming integration, and queue event mappings.
Runtime secret values come from one existing Secrets Manager JSON secret.

**Tech Stack:** TypeScript, Express, Docker, AWS Lambda, API Gateway REST,
DynamoDB on-demand, SQS, CloudFormation, Secrets Manager.

---

### Task 1: Prove the Lambda packaging contract

**Files:**
- Create: `scripts/serverless-runtime-contract.test.mjs`
- Modify: `scripts/serverless-async-contract.test.mjs`

1. Add failing static tests for the API/worker image targets.
2. Require REST response streaming and bounded concurrency.
3. Require DynamoDB on-demand TTL and secret dynamic references.
4. Run the tests and confirm the new contract fails.

### Task 2: Make the SQS handler cold-start safe

**Files:**
- Modify: `backend/src/shared/async/sqs-lambda.ts`
- Modify: `backend/tests/sqs-async.test.mjs`

1. Add failing tests for one-time runtime initialization.
2. Initialize encryption, MongoDB, and storage readiness before processing.
3. Keep initialization retryable after a failed cold start.
4. Re-run focused async tests.

### Task 3: Add Lambda container targets

**Files:**
- Modify: `backend/Dockerfile`

1. Keep the existing default container target unchanged.
2. Add a pinned Lambda Web Adapter API target.
3. Add a Node Lambda worker target for the SQS handler.
4. Build both targets and inspect their commands and users.

### Task 4: Add deployable runtime infrastructure

**Files:**
- Modify: `deploy/aws/serverless/async.yml`
- Create: `deploy/aws/serverless/runtime.yml`
- Modify: `deploy/aws/serverless/cost-profile.json`
- Modify: `scripts/verify-serverless-cost-guardrail.mjs`

1. Keep queue ownership in the async template.
2. Move function policies and event mappings into the runtime template.
3. Add API Gateway REST streaming proxy integration.
4. Add DynamoDB on-demand TTL and least-privilege roles.
5. Use only Secrets Manager dynamic references for secret values.
6. Scan every serverless template in the cost guardrail.

### Task 5: Verify and record evidence

**Files:**
- Modify: `docs/15_PHASE.md`
- Modify: `PROJECT_MEMORY.md`

1. Run focused tests, full backend tests, lint, typecheck, and build.
2. Build and smoke-test both Lambda image targets locally.
3. Run serverless, deployment, cost, and diff contracts.
4. Record mocked/local/live verification boundaries.
5. Do not create or modify AWS resources.
