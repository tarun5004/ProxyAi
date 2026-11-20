# ProxiAI Serverless Wave 0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a green repository baseline and lock the cost-bounded AWS serverless migration contract before creating cloud resources.

**Architecture:** Wave 0 makes no AWS mutations. It preserves unfinished structured-output work behind local tests, records the ECS-to-serverless supersession, and adds a deterministic release guard that rejects forbidden always-on resources and unsafe monthly assumptions.

**Tech Stack:** TypeScript, Node.js test runner, Markdown ADRs, PowerShell/AWS CLI read-only verification

**Spec:** `docs/superpowers/specs/2026-11-20-proxiai-cost-bounded-serverless-design.md`

## Global Constraints

- Work directly on `main` only because the user explicitly approved direct-main execution.
- Do not stage or alter unrelated dirty files.
- Do not create, update, or delete AWS resources in Wave 0.
- Preserve the chat security order and fail-closed behavior.
- Use `ap-south-1` for all future AWS resources.
- Reject NAT Gateway, ALB, ECS/EC2 service, ElastiCache, DocumentDB, OpenSearch, provisioned concurrency, and provisioned DynamoDB capacity.
- Target at most USD 3 estimated monthly steady-state cost, leaving margin below USD 5.
- Never print or commit secrets.

## Review Focus

- Existing incomplete structured-output edits must compile without silently changing the public chat contract.
- Invalid structured schemas must fail before any provider interaction.
- Historical ECS evidence must remain visible while its unfinished certification is marked superseded, not passed.
- Cost verification must fail when a forbidden always-on resource appears in the serverless template.
- Conflicting AWS Free Plan state must block deployment while allowing local planning and validation.

---

### Task 1: Recover the backend baseline

**Files:**
- Modify: `backend/src/features/chat/chat.schema.ts`
- Preserve: `backend/src/features/chat/structured-output.ts`
- Test: `backend/tests/structured-output.test.mjs`

**Interfaces:**
- Consumes: `structuredOutputSchema`, `validateStructuredOutput`, and `createStructuredOutputInstruction` from `backend/src/features/chat/structured-output.ts`.
- Produces: a compilable backend and tested internal structured-output helpers without exposing an unfinished API field.

- [ ] **Step 1: Write failing structured-output tests**

Add tests for a valid bounded schema, invalid names, zero/thirteen fields,
valid strict output, malformed JSON, type mismatch, extra keys, and the
provider instruction.

- [ ] **Step 2: Run the focused test and observe RED**

Run: `npm run build && node --test tests/structured-output.test.mjs`
from `backend/`.

Expected: FAIL because `chat.schema.ts` does not compile.

- [ ] **Step 3: Repair only the broken chat schema syntax**

Restore the existing public request fields and refinements. Do not add
`outputSchema` to `chatStreamRequestSchema` until an end-to-end provider and
response validation task exists.

- [ ] **Step 4: Run focused verification**

Run: `npm run build && node --test tests/structured-output.test.mjs`
from `backend/`.

Expected: PASS.

- [ ] **Step 5: Run backend typecheck**

Run: `npm run typecheck` from `backend/`.

Expected: PASS.

- [ ] **Step 6: Commit the focused baseline repair**

Stage only the repaired schema, helper, provider type extension, and focused
test.

Commit: `fix(chat): recover structured output baseline`

### Task 2: Supersede the ECS deployment contract

**Files:**
- Modify: `docs/07_DEPLOYMENT_ARCHITECTURE.md`
- Modify: `docs/10_ADR.md`
- Modify: `docs/15_PHASE.md`
- Modify: `PROJECT_MEMORY.md`

**Interfaces:**
- Consumes: the approved design spec and historical Phase 12 evidence.
- Produces: ADR-024 and an active Phase 13 serverless migration contract.

- [ ] **Step 1: Add a deployment-contract assertion that detects the active architecture**

Update the existing deployment verification script so it requires an explicit
serverless supersession marker while retaining checks for historical ECS
artifacts.

- [ ] **Step 2: Run the deployment contract and observe RED**

Run: `node scripts/verify-deployment-contract.mjs`.

Expected: FAIL because the supersession marker is absent.

- [ ] **Step 3: Document the approved supersession**

Add ADR-024, preserve Phase 12 as historical and not certified, and activate
Phase 13 as the cost-bounded serverless re-platform. Record exact non-goals,
cost boundary, migration waves, and evidence limits.

- [ ] **Step 4: Run the deployment contract**

Run: `node scripts/verify-deployment-contract.mjs`.

Expected: PASS.

- [ ] **Step 5: Commit the architecture contract**

Commit: `docs(aws): approve cost-bounded serverless replatform`

### Task 3: Add deterministic cost guardrails

**Files:**
- Create: `deploy/aws/serverless/cost-profile.json`
- Create: `scripts/verify-serverless-cost-guardrail.mjs`
- Create: `scripts/verify-serverless-cost-guardrail.test.mjs`
- Modify: `PROJECT_MEMORY.md`

**Interfaces:**
- Consumes: a JSON profile containing region, monthly request assumptions,
  maximum estimated cost, and forbidden resource types.
- Produces: `verifyCostGuardrail(profile, templateText)` and a CLI that exits
  non-zero on unsafe configuration.

- [ ] **Step 1: Write failing guardrail tests**

Cover the approved profile, cost above USD 3, wrong region, and each forbidden
resource family. Assert that no secret values are required or printed.

- [ ] **Step 2: Run tests and observe RED**

Run: `node --test scripts/verify-serverless-cost-guardrail.test.mjs`.

Expected: FAIL because the verifier does not exist.

- [ ] **Step 3: Implement the verifier and approved profile**

Use deterministic arithmetic and plain-text template inspection. Keep pricing
assumptions explicit and versioned; do not call paid APIs.

- [ ] **Step 4: Run guardrail tests**

Run: `node --test scripts/verify-serverless-cost-guardrail.test.mjs`.

Expected: PASS.

- [ ] **Step 5: Run the real profile check**

Run: `node scripts/verify-serverless-cost-guardrail.mjs`.

Expected: PASS with region, estimated monthly cost, and safe status only.

- [ ] **Step 6: Commit the cost gate**

Commit: `test(aws): enforce serverless demo cost guardrails`

### Task 4: Close Wave 0 locally

**Files:**
- Modify: `docs/15_PHASE.md`
- Modify: `PROJECT_MEMORY.md`

**Interfaces:**
- Consumes: Tasks 1-3 verification evidence.
- Produces: a Wave 0 completion record and explicit deployment hold.

- [ ] **Step 1: Run focused release checks**

Run backend structured-output tests, backend typecheck/build, deployment
contract, cost guardrail tests, and `git diff --check`.

Expected: PASS.

- [ ] **Step 2: Recheck AWS plan state read-only**

Run: `aws freetier get-account-plan-state --profile proxiai-serverless --region ap-south-1`.

Expected: Record the real status without mutating AWS.

- [ ] **Step 3: Update the phase ledger**

Mark only Wave 0 complete. Keep AWS deployment blocked if the CLI status is
not active or cost controls are not deployed.

- [ ] **Step 4: Commit Wave 0 evidence**

Commit: `docs(phase13): record serverless wave zero evidence`
