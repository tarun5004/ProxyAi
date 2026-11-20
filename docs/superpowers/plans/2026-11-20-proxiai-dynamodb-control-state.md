# ProxiAI DynamoDB Control State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Redis-backed idempotency, login/chat rate limits, and provider-health state with optional DynamoDB on-demand adapters while preserving fail-closed behavior and the current Redis runtime until BullMQ is replaced in P13-03.

**Architecture:** `CONTROL_STATE_BACKEND` selects `redis` or `dynamodb`. A single DynamoDB table with partition key `pk` stores short-lived records with numeric `expiresAt` TTL values; every adapter also checks expiry during reads because DynamoDB TTL deletion is asynchronous. Existing services keep their public behavior, while backend-specific operations are hidden behind small semantic store interfaces.

**Tech Stack:** TypeScript, Zod, AWS SDK for JavaScript v3, DynamoDB DocumentClient, Node test runner

**Spec:** `docs/superpowers/specs/2026-11-20-proxiai-cost-bounded-serverless-design.md`

## Global Constraints

- Work directly on `main` only because the user explicitly approved direct-main execution.
- Do not stage or alter unrelated dirty files.
- Do not create, update, or delete AWS resources.
- Preserve the documented chat security order and fail-closed behavior.
- Use DynamoDB on-demand semantics with conditional writes and TTL attributes.
- Keep Redis available for BullMQ until P13-03 replaces the queue infrastructure.
- Use `ap-south-1` for the target deployment, but read the runtime region from `AWS_REGION`.
- Never log or persist raw prompts, responses, passwords, tokens, cookies, URIs, keys, or ciphertext.
- Prefer existing files; add a new file only for a genuinely shared responsibility.

## Review Focus

- Expired DynamoDB items still physically present must behave as absent.
- Concurrent idempotency reservations must admit exactly one winner.
- Conditional-write failures must map to safe canonical application errors, not SDK details.
- Partial rate-limit write failure may over-count conservatively but must never bypass a limit.
- Redis-backed queue startup must remain unchanged until P13-03.

---

### Task 1: Runtime Selection and Shared DynamoDB Client

**Files:**
- Modify: `backend/src/config/runtime-env.ts`
- Modify: `backend/.env.example`
- Modify: `backend/tests/auth-config.test.mjs`
- Modify: `backend/package.json`
- Modify: `backend/package-lock.json`
- Create: `backend/src/shared/lib/dynamodb.ts`

**Interfaces:**
- Produces: `runtimeEnv.CONTROL_STATE_BACKEND`, `runtimeEnv.AWS_REGION`, `runtimeEnv.DYNAMODB_CONTROL_STATE_TABLE`
- Produces: `getControlStateDocumentClient(): DynamoDBDocumentClient`
- Produces: `getControlStateTableName(): string`
- Produces: `isConditionalCheckFailed(error: unknown): boolean`

- [ ] **Step 1: Add failing environment tests**

Add tests proving Redis remains the default, DynamoDB mode requires region and table, and valid DynamoDB settings are parsed without printing secret values.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm run build && node --test tests/auth-config.test.mjs`

Expected: FAIL because the DynamoDB control-state variables are not parsed or validated.

- [ ] **Step 3: Add the minimal environment schema and SDK dependency**

Install `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb`, then add the lazy shared DocumentClient boundary. Do not make a network call during module import.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `npm run build && node --test tests/auth-config.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/config/runtime-env.ts backend/.env.example backend/tests/auth-config.test.mjs backend/package.json backend/package-lock.json backend/src/shared/lib/dynamodb.ts
git commit -m "feat(runtime): add DynamoDB control-state selection"
```

### Task 2: Idempotency DynamoDB Adapter

**Files:**
- Modify: `backend/src/shared/idempotency/idempotency.service.ts`
- Modify: `backend/tests/observability-idempotency.test.mjs`
- Create: `backend/tests/dynamodb-control-state.test.mjs`

**Interfaces:**
- Consumes: shared DynamoDB client and table from Task 1
- Produces: semantic `IdempotencyStore` reserve, complete, and release operations
- Produces: `createDynamoDbIdempotencyStore(client?, tableName?, now?)`

- [ ] **Step 1: Add failing DynamoDB idempotency tests**

Prove one concurrent winner, tenant/user opaque keys, processing/completed TTLs, fingerprint mismatch handling, pre-provider release, expired-item reuse, and safe fail-closed errors.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm run build && node --test tests/dynamodb-control-state.test.mjs`

Expected: FAIL because the DynamoDB idempotency adapter does not exist.

- [ ] **Step 3: Refactor the store contract and implement conditional writes**

Keep service behavior unchanged. Redis uses its existing Lua scripts behind the semantic interface; DynamoDB uses conditional `Put`, `Update`, `Delete`, and consistent `Get` operations.

- [ ] **Step 4: Run focused idempotency tests and verify GREEN**

Run: `npm run build && node --test tests/dynamodb-control-state.test.mjs tests/observability-idempotency.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/shared/idempotency/idempotency.service.ts backend/tests/observability-idempotency.test.mjs backend/tests/dynamodb-control-state.test.mjs
git commit -m "feat(idempotency): add DynamoDB conditional store"
```

### Task 3: Shared Login and Chat Rate Limits

**Files:**
- Create: `backend/src/shared/control-state/rate-limit.store.ts`
- Modify: `backend/src/features/auth/login-rate-limit.service.ts`
- Modify: `backend/src/features/chat/chat-control.service.ts`
- Modify: `backend/tests/auth-primitives.test.mjs`
- Modify: `backend/tests/dynamodb-control-state.test.mjs`

**Interfaces:**
- Consumes: shared DynamoDB client and table from Task 1
- Produces: `RateLimitStore.increment(key, windowMs): Promise<{ count: number; retryAfterMs: number }>`
- Produces: Redis and DynamoDB store factories selected by `CONTROL_STATE_BACKEND`

- [ ] **Step 1: Add failing rate-limit tests**

Prove active-window increments, expired-window reset, login and chat limit enforcement, opaque keys, and safe dependency failure behavior.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run build && node --test tests/auth-primitives.test.mjs tests/dynamodb-control-state.test.mjs`

Expected: FAIL because the semantic shared store and DynamoDB implementation do not exist.

- [ ] **Step 3: Implement the shared rate-limit store and update services**

Use bounded retry around expired-item reset races. Login and chat services may conservatively over-count on a partial dependency failure but must fail closed.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm run build && node --test tests/auth-primitives.test.mjs tests/dynamodb-control-state.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/shared/control-state/rate-limit.store.ts backend/src/features/auth/login-rate-limit.service.ts backend/src/features/chat/chat-control.service.ts backend/tests/auth-primitives.test.mjs backend/tests/dynamodb-control-state.test.mjs
git commit -m "feat(rate-limit): add DynamoDB control-state store"
```

### Task 4: Provider Health DynamoDB Adapter

**Files:**
- Modify: `backend/src/features/providers/provider-health.store.ts`
- Modify: `backend/tests/provider-health.worker.test.mjs`
- Modify: `backend/tests/provider-observability.test.mjs`
- Modify: `backend/tests/dynamodb-control-state.test.mjs`

**Interfaces:**
- Consumes: shared DynamoDB client and table from Task 1
- Produces: semantic `ProviderHealthStore` read and write operations
- Produces: `createDynamoDbProviderHealthStore(client?, tableName?, now?)`

- [ ] **Step 1: Add failing provider-health tests**

Prove DynamoDB writes TTL state, missing/expired/invalid/read-failure state becomes `UNKNOWN`, and write failures remain visible to the worker.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run build && node --test tests/provider-health.worker.test.mjs tests/provider-observability.test.mjs tests/dynamodb-control-state.test.mjs`

Expected: FAIL because the provider-health DynamoDB adapter does not exist.

- [ ] **Step 3: Implement the semantic store and backend selection**

Preserve conservative routing: only `UNHEALTHY` is skipped; missing, stale, invalid, or unavailable state remains `UNKNOWN`.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm run build && node --test tests/provider-health.worker.test.mjs tests/provider-observability.test.mjs tests/dynamodb-control-state.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/features/providers/provider-health.store.ts backend/tests/provider-health.worker.test.mjs backend/tests/provider-observability.test.mjs backend/tests/dynamodb-control-state.test.mjs
git commit -m "feat(provider): add DynamoDB health state store"
```

### Task 5: Verification and Phase Evidence

**Files:**
- Modify: `docs/15_PHASE.md`
- Modify: `PROJECT_MEMORY.md`

**Interfaces:**
- Consumes: all Task 1-4 behavior
- Produces: P13-02 completion evidence and P13-03 next-task pointer

- [ ] **Step 1: Run focused and broad backend gates**

Run: `npm run lint`, `npm run typecheck`, `npm run build`, focused control-state tests, then `npm test`.

Expected: focused gates pass. Any unrelated infrastructure-dependent failure must be reported exactly and must not be hidden.

- [ ] **Step 2: Run repository guardrails**

Run: `node scripts/verify-serverless-cost-guardrail.mjs` and inspect `git diff --check` plus `git status --short`.

Expected: cost gate passes, diff check is clean, unrelated dirty files remain unstaged.

- [ ] **Step 3: Update phase and project memory**

Record exact test evidence, keep AWS deployment held, mark P13-02 complete only if its acceptance gates pass, and set P13-03 as next.

- [ ] **Step 4: Commit**

```bash
git add docs/15_PHASE.md PROJECT_MEMORY.md
git commit -m "docs(phase13): record DynamoDB control-state evidence"
```
