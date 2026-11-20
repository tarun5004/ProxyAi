# ProxiAI SQS and Lambda Async Migration Plan

**Goal:** Replace the AWS runtime's BullMQ/Redis queue dependency with SQS and
Lambda while reusing the existing validated job contracts and idempotent
business processors.

**Approved design:**
`docs/superpowers/specs/2026-11-20-proxiai-cost-bounded-serverless-design.md`.

## Important boundary

- AWS mode uses `CONTROL_STATE_BACKEND=dynamodb` and `ASYNC_BACKEND=sqs`, so it
  does not need Redis.
- Local compatibility keeps `ASYNC_BACKEND=bullmq` until the later Lambda API
  packaging task is complete.
- SQS is at-least-once. Existing MongoDB worker ledgers and idempotent upserts
  remain the final duplicate-effect protection.
- No AWS resource is created in this task.

## Task 1 — Add validated SQS runtime configuration

**Files:**
- Modify `backend/src/config/runtime-env.ts`
- Modify `backend/.env.example`
- Modify `backend/tests/auth-config.test.mjs`
- Modify `backend/package.json` and lockfile

Add `ASYNC_BACKEND=bullmq|sqs`, require Redis only for Redis-backed runtime
features, and require AWS region plus an allowlisted queue URL map in SQS mode.
Write failing configuration tests first.

## Task 2 — Add the shared SQS producer

**Files:**
- Create `backend/src/shared/async/sqs.ts`
- Modify existing feature queue modules
- Add focused SQS tests

Use one lazy AWS SDK v3 client. Validate every payload before sending. Return a
small transport-neutral job receipt. Never log message bodies.

## Task 3 — Add the Lambda partial-batch consumer

**Files:**
- Create `backend/src/shared/async/sqs-lambda.ts`
- Modify worker modules to use transport-neutral errors and context
- Add focused Lambda batch tests

Dispatch by trusted queue ARN plus validated job type. Return only failed SQS
message identifiers so successful records are deleted and failed records retry
or reach the DLQ. Reuse existing business processors.

## Task 4 — Add the Redis-free AWS runtime contract

**Files:**
- Modify startup, readiness, and shutdown helpers
- Modify recovery queue inspection for SQS semantics
- Create `deploy/aws/serverless/async.yml`
- Add deployment-contract tests

Skip Redis connection/readiness when both control state and async transport are
AWS-managed. Define on-demand SQS queues, DLQs, bounded event-source mappings,
partial batch responses, and least-privilege queue access without deploying.

## Task 5 — Verify and record evidence

Run backend lint, typecheck, build, focused tests, full backend tests, serverless
cost guardrail, deployment-contract tests, and `git diff --check`. Update
`docs/15_PHASE.md` and `PROJECT_MEMORY.md` only after all gates pass.

