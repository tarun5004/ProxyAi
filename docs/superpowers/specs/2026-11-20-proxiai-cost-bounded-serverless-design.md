# ProxiAI Cost-Bounded Serverless Design

**Status:** Approved for implementation on 2026-11-20

## Goal

Re-platform the recruiter demo from always-on container infrastructure to a
request-driven AWS architecture that is secure, explainable in interviews,
and designed for very low demo traffic.

## Budget Contract

- AWS project: Free Plan with USD 100 promotional credits.
- Selected Region: `ap-south-1` (Asia Pacific, Mumbai).
- Steady-state design target: at most USD 3 per month before promotional
  credits, leaving margin below the user's USD 5 operating target.
- AWS Budgets and alarms are warning controls, not a guaranteed hard stop.
- No resource may be deployed until the CLI project-plan state and cost
  guardrails are reconciled. The console currently shows available credits,
  while `aws freetier get-account-plan-state` still reports `NOT_STARTED`.
- Forbidden always-on cost sources: NAT Gateway, Application Load Balancer,
  ECS/EC2 services, ElastiCache, DocumentDB, OpenSearch, provisioned Lambda
  concurrency, and provisioned DynamoDB capacity.

## Target Architecture

### Public Web

- `proxiai.me`: static landing output on S3 behind CloudFront.
- `app.proxiai.me`: preserve the current Next.js application contract. Prefer
  static hosting only after all server-only routes are removed or replaced;
  otherwise use a request-driven Lambda-compatible runtime.
- Browser traffic must use explicit public API endpoints; secrets never enter
  browser bundles.

### API

- API Gateway REST API fronts a Node.js Lambda application.
- REST API is selected because the current chat contract needs streamed/SSE
  responses and AWS response streaming support is available for REST APIs.
- The existing Express server is packaged as a Lambda container image with the
  AWS Lambda Web Adapter. This preserves the tested HTTP, cookie, middleware,
  and SSE behavior instead of duplicating it in a Lambda-specific router.
- The adapter waits only for `/health/live`, proving that the local listener is
  active. The existing `/health/ready` route and API readiness middleware keep
  returning safe `503` responses until MongoDB and encryption are ready.
- Lambda Web Functions were considered but rejected for this deployment because
  they are not currently available in the approved `ap-south-1` Region.
- A native API Gateway event-to-Express rewrite was rejected because it would
  add custom header, cookie, disconnect, and streaming translation code without
  improving the low-traffic demo architecture.
- The existing security order is immutable:
  authentication -> organisation/permissions -> validation -> idempotency ->
  rate limit -> PII -> risk -> policy -> cache -> routing -> provider ->
  persistence -> background jobs.
- Blocked prompts make zero provider calls.

### State and Data

- MongoDB Atlas M0 remains the primary tenant database to avoid a high-risk
  application rewrite.
- DynamoDB on-demand stores short-lived idempotency, rate-limit, provider
  health, and demo-session state with TTL and conditional writes.
- Redis is removed only after each fail-closed Redis responsibility has a
  tested DynamoDB replacement.
- One existing AWS Secrets Manager JSON secret supplies runtime secrets through
  CloudFormation dynamic references. No secret value is committed or passed as
  a plaintext stack parameter. The bounded USD 0.40 monthly secret cost is
  included in the cost profile.

### Async Work

- SQS standard queues replace BullMQ for billing, analytics, and bounded
  background work.
- Lambda event-source mappings use controlled batch size, partial batch
  responses, maximum concurrency, idempotent consumers, and DLQs.
- No continuously running worker is retained. Lambda scales to zero when
  queues are empty.
- Periodic provider health calls are removed from the always-on schedule;
  health becomes cached, request-driven, and bounded.

### Recruiter Demo Login

- A dedicated synthetic NovaStack demo organisation is used.
- The landing page may display a demo username and a controlled credential
  reveal, but plaintext passwords are never committed or logged.
- The backend issues a six-minute, non-refreshable `PUBLIC_ADMIN_DEMO`
  session.
- The session may read approved admin views and use isolated demo chat.
- All admin mutations, exports, cross-user chat reads, billing changes, and
  security changes are denied server-side.

### Public ProxiAI Knowledge Assistant

- A separate Python FastAPI + Mangum Lambda serves unauthenticated questions
  about ProxiAI only.
- A bounded LangGraph flow performs validation -> retrieval -> confidence ->
  answer/refusal.
- Retrieval uses a curated public-safe corpus and a small local Hugging Face
  embedding model. It never reads tenant data or private admin data.
- It has strict request, token, timeout, and concurrency limits and stores no
  conversation history.

## Delivery Strategy

1. Recover the currently broken local baseline without deleting unfinished
   user work.
2. Supersede the uncompleted ECS certification contract in documentation.
3. Add deterministic cost and forbidden-resource gates.
4. Replace Redis control state with DynamoDB behind existing interfaces.
5. Replace BullMQ producers/consumers with SQS/Lambda adapters.
6. Add Lambda/API Gateway deployment packaging and static hosting.
7. Add the bounded public demo login and knowledge assistant.
8. Run local release gates, deploy manually with least privilege, and perform
   one controlled live AI request.

## P13-04 Reference Basis

- API Gateway REST response streaming:
  <https://docs.aws.amazon.com/apigateway/latest/developerguide/response-transfer-mode.html>
- Lambda response streaming:
  <https://docs.aws.amazon.com/lambda/latest/dg/configuration-response-streaming.html>
- AWS Lambda Web Adapter:
  <https://github.com/aws/aws-lambda-web-adapter>
- Lambda container images:
  <https://docs.aws.amazon.com/lambda/latest/dg/images-create.html>
- CloudFormation Secrets Manager references:
  <https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-secretsmanager.html>

## Failure and Security Rules

- Dependency failures remain fail-closed.
- Encryption failure never falls back to plaintext.
- Every tenant-owned query includes `orgId`.
- Queue delivery is at-least-once; consumers must be idempotent.
- No raw prompt, response, password, token, cookie, URI, key, or ciphertext is
  written to logs or deployment outputs.
- CI/CD may be configured before it can run, but documentation must call it
  configured and externally unverified until a real workflow succeeds.

## Non-Goals

- Multi-region deployment.
- Kubernetes or Kafka.
- Paid vector databases.
- A native AWS database migration during this re-platform.
- Public write-capable administration.
- Claiming production readiness from mocked or local-only evidence.
