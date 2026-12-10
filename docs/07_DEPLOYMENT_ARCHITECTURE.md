# ProxiAI AWS Deployment Architecture

**Document ID:** DEPLOY-001
**Status:** Serverless runtime deployed; final public frontend verification pending
**Active Contract Marker:** `SERVERLESS_SUPERSESSION: ACTIVE`
**Target:** Cost-bounded, request-driven AWS services in `ap-south-1`

## 1. Purpose

This document preserves the historical ECS deployment boundary and records its
approved supersession. Historical ECS evidence remains valid for explaining
the earlier architecture, but unfinished ECS certification is not treated as
complete and no new ECS resources are approved for the recruiter demo.

## 1.1 Approved Serverless Supersession — 2026-11-20

ADR-031 supersedes ADR-011, ADR-012, ADR-022, and ADR-023 for the target AWS
deployment. Migration is incremental: the current Redis/BullMQ runtime remains
the regression baseline until each responsibility has a tested replacement.

The active target is:

- a private S3 bucket and CloudFront distribution for static landing assets;
- a separate CloudFront distribution and image-based Next.js Lambda for the
  request-driven application at the future `app.proxiai.me` origin;
- same-origin `/api/*` and `/health/*` CloudFront behaviors that forward to the
  Regional API Gateway while keeping backend origins out of browser code;
- API Gateway REST API and Node.js Lambda for the application API and streamed
  chat responses;
- DynamoDB on-demand with TTL and conditional writes for short-lived control
  state;
- SQS with Lambda consumers, DLQs, partial batch responses, bounded retries,
  and idempotent processing for background work;
- MongoDB Atlas M0 as the existing tenant data store;
- a separate bounded Python FastAPI/Mangum Lambda for the public ProxiAI
  knowledge assistant;
- Secrets Manager or encrypted deployment inputs for runtime secrets.

The design forbids NAT Gateway, Application Load Balancer, ECS/EC2 services,
ElastiCache, DocumentDB, OpenSearch, provisioned Lambda concurrency, and
provisioned DynamoDB capacity. The steady-state estimate must remain at or
below USD 3 per month before promotional credits, leaving margin below the USD
5 operating target. AWS alarms are warnings, not a guaranteed hard stop.

The static bucket blocks public access. CloudFront uses origin access control
for both S3 and the IAM-protected Lambda Function URL. Dynamic application and
API responses disable caching, while immutable `/_next/static/*` assets use the
managed optimized cache policy. No function uses provisioned concurrency, so
the compute still scales to zero. The new AWS account currently exposes the
minimum regional concurrency quota of 10 and requires all 10 executions to
remain unreserved. For that reason, the templates keep reserved concurrency
optional and disabled by default. API Gateway throttles, SQS event-source
maximum concurrency, application budgets, and the regional account quota keep
the demo bounded until AWS raises that quota.

The registry, async queues, assistant, and API/worker runtime stacks are live
in `ap-south-1`. Direct API liveness and readiness both return HTTP 200. The
assistant infrastructure is live, but its controlled provider verification is
blocked by an expired Groq key. The frontend stack and credential-backed demo
login remain the final P13-08 work because the protected demo password has not
yet been supplied. Custom domains and DNS are intentionally outside this
current CloudFront-default-domain release boundary.

## 2. Historical ECS Platform

The superseded Phase 12 deployment system was:

- Docker images in Amazon ECR;
- three Amazon ECS/Fargate services for staging, production, and rollback;
- an internet-facing Application Load Balancer while the public demo is active;
- Route 53 and ACM-managed TLS;
- AWS Secrets Manager runtime secret injection;
- CloudWatch logs;
- MongoDB Atlas;
- a managed Redis service compatible with BullMQ;
- GitHub Actions using AWS OIDC rather than long-lived AWS keys.

## 2.1 Current Readiness State

The 2026-08-21 recovery run restored the ALB, NAT Gateway, Route 53 record,
frontend task, and API task. Public frontend and API health subsequently
returned HTTP 200. The worker cannot currently remain healthy because the
external Upstash request quota is exhausted; the exposed Redis credential must
also be rotated before another release attempt. Current-SHA CI, protected smoke
credentials, encryption selectors, worker health, and staging/rollback evidence
remain live release gates. No Lightsail instance is required or approved as the
canonical Phase 12 target.

GCP and Cloud Run are no longer approved deployment targets.

## 3. Deployment Parameters

The following values are intentionally parameters and must be supplied before
infrastructure deployment:

- AWS account ID;
- AWS region;
- staging and production public hostnames;
- Route 53 hosted-zone ID;
- ACM certificate ARN or certificate domain;
- VPC, subnet, and NAT/private-connectivity choices;
- ECS task CPU, memory, desired counts, and autoscaling limits;
- MongoDB Atlas networking and backup settings;
- managed Redis product, endpoint, TLS/auth settings, and capacity;
- GitHub repository and deployment-approval identities.

No source file may contain invented production values for these parameters.

## 4. Public Domain Strategy

Each environment uses one canonical public application origin supplied as a
deployment parameter. The ALB routes:

- `/api/*` and `/health/*` to the API target group;
- all other paths to the frontend target group.

The browser calls the same origin through relative `/api/v1` paths. This keeps
the frontend image environment-neutral and allows the same image digest to move
from staging to production without rebuilding. The backend
`FRONTEND_ORIGIN` value is the exact environment origin.

No domain name is hardcoded in the repository.

## 5. Deployable Units

### 5.1 Frontend service

- Next.js production server;
- container port `3000`;
- no provider, database, JWT, Redis, or cloud secret;
- container health path `/healthz` (the ALB may use `/healthz` when a
  dedicated frontend target-group health check is configured);
- no local filesystem/session authority.

### 5.2 API service

- Express HTTP API only;
- container port `8080` by default, overridden through validated `PORT`;
- public traffic only through the ALB;
- `/health/live` for process health;
- `/health/ready` for MongoDB and Redis readiness;
- publishes BullMQ jobs but does not run business workers.

### 5.3 Worker service

- same backend image as the API where practical;
- command `npm run start:worker`;
- no HTTP listener and no public port;
- runs billing, analytics, anomaly, provider-health, and enqueue-recovery
  workers and schedules;
- desired count starts as an explicit deployment parameter;
- operational health is verified through process status, CloudWatch events,
  Redis-backed worker heartbeat, and queue smoke checks.

## 6. ECR and ECS Boundaries

Two ECR repositories are required:

- frontend image;
- backend image shared by API and worker.

Three ECS services are required:

- frontend service using the frontend image;
- API service using the backend image and API command;
- worker service using the same backend image and worker command.

Images are addressed by immutable commit-SHA tags and image digests. Production
must receive the exact digests tested in staging. `latest` is not a deployment
identity.

## 7. Networking

- The ALB is the only public compute entry point.
- Frontend, API, and worker tasks run in private subnets.
- Frontend and API security groups allow inbound traffic only from the ALB on
  their container ports.
- Worker tasks accept no inbound application traffic.
- Tasks require controlled outbound access to MongoDB Atlas, managed Redis,
  Groq, ECR, CloudWatch, and Secrets Manager as applicable.
- MongoDB Atlas and Redis connectivity must use approved private connectivity
  where selected; otherwise outbound addresses and allowlists are explicit
  deployment parameters.
- Redis is never publicly reachable.

Service discovery is not required because application services do not call one
another directly; the browser uses the ALB and all services access managed
dependencies through configured endpoints.

## 8. Redis and BullMQ Production Contract

The selected managed Redis service must support the Redis commands and blocking
connections BullMQ requires. Deployment must verify:

- TLS and authentication;
- private network access;
- `noeviction` or another explicitly validated non-lossy queue policy;
- cluster-mode compatibility with the single-URL ioredis configuration;
- connection limits for the API, worker queues, and worker connections;
- persistence/failover characteristics;
- security-group access only from API and worker tasks.

The exact managed Redis product remains a deployment parameter until approved.

## 9. MongoDB Atlas Contract

- Staging and production use separate databases or projects.
- TLS is mandatory through the Atlas connection string.
- Network access is restricted to approved task egress/private connectivity.
- Backups are enabled before production data is accepted.
- Required indexes are applied through the explicit idempotent deployment
  command before application rollout.
- Destructive migrations do not run automatically on API or worker startup.

One-time interview staging exception: the first shared-demo validation may
reuse the existing production-named ALB, target groups, Atlas database, Upstash
Redis endpoint, and runtime secret to avoid duplicate infrastructure cost.
Dedicated staging ECS task/service names and a dedicated smoke identity remain
required. The temporary staging origin may use the ALB DNS over HTTP; production
still requires HTTPS with an approved domain and ACM certificate. Staging tasks
must be scaled to zero and removed from shared target groups before production
promotion. This exception does not redefine the final isolation architecture.

## 10. Configuration and Secrets

### Public frontend configuration

- API paths are same-origin and relative; no environment-specific API hostname
  is embedded in the image.

### Backend and worker secrets

- `MONGO_URI`
- `REDIS_URL`
- `JWT_ACCESS_SECRET`
- `AUTH_RATE_LIMIT_SECRET`
- `GROQ_API_KEY`

Before deploying the Phase 9 build or enabling encrypted titles/content, the
same environment-scoped secret must contain:

- `MESSAGE_ENCRYPTION_KEYS_JSON`
- `MESSAGE_ENCRYPTION_ACTIVE_KEY_VERSION`

These keys are stored in one environment-scoped AWS Secrets Manager JSON
secret. Production uses `proxiai/production`; ECS injects only the keys required
by each task. Secret values never enter Docker build arguments, image layers,
GitHub logs, frontend bundles, or committed environment files.
The application may remain metadata-only without these Phase 9 keys only while
no active organisation uses encrypted storage. Removing an old key version
before verified re-encryption is prohibited.

### Runtime configuration

- `NODE_ENV`, `LOG_LEVEL`, `PORT`, and `FRONTEND_ORIGIN`;
- access/refresh token lifetimes;
- chat rate limits;
- idempotency TTLs;
- `GROQ_MODEL` and provider timeout;
- `COMMIT_SHA`.

Task-role secret access follows least privilege. API and worker environment
contracts may differ, but both remain strictly validated.

## 11. Health Contract

- API liveness means the HTTP process is running.
- API readiness means required MongoDB and Redis connections are ready.
- Provider health is routing/operational state and does not make the base API
  process unready.
- Frontend ALB health uses the dependency-free `/healthz` route.
- Worker health uses the private heartbeat-backed `/healthz` endpoint on port
  `9464`; ECS marks the task unhealthy when any managed worker heartbeat is
  unavailable or stale.

## 11.1 Phase 10 metrics boundary

Prometheus scrapes process-local API and worker registries over private runtime
networking only. The API may serve `GET /metrics` on its existing container
port, while the worker uses validated internal-only port `9464`. The ALB and
public security groups must not route or expose either endpoint. The frontend
has no metrics endpoint.

ECS declares worker container port `9464` without a target group or public
security-group rule. Local Compose exposes it only to the private container
network. Any future scraper must use an explicit private-network rule rather
than changing application authentication or public routing.

One validated Grafana dashboard definition and bounded alert rules consume only
the metrics approved in the TDD. They must not query or display raw prompts,
responses, tenant IDs, user IDs, request IDs, queue payloads, or secrets.

The deep-stopped portfolio demo has an explicit zero-recurring-cost operational
waiver: no continuous Prometheus scraper, hosted Grafana, or automatic alert
delivery is currently running. After an approved demo deep-start, the operator
performs the checks in `deploy/observability/README.md`. This waiver does not
authorize public metrics exposure and must not be described as hosted
monitoring.

CloudWatch JSON logs remain the deployment log sink with the approved seven-day
retention. Prometheus/Grafana do not replace append-only RequestLog, Billing,
Analytics, or AuditLog product records.

## 12. Migration and Index Deployment

The deployment pipeline runs an explicit idempotent index command before API
and worker rollout. It must:

- connect using validated MongoDB configuration;
- create only approved schema-declared indexes;
- fail the deployment on errors;
- avoid deleting data or running destructive schema changes;
- be safe to rerun.

Production backup confirmation is a manual deployment prerequisite. Application
rollback does not automatically roll back database changes.

## 12.1 Infrastructure definitions

- `deploy/aws/registry.yml` creates the two shared immutable ECR repositories
  used to promote identical image digests from staging to production.
- `deploy/aws/foundation.yml` adopts explicit existing cluster, networking,
  ALB, target-group, IAM-role, log-group, and runtime-secret identifiers. It may
  create retained 7-day log groups or the missing HTTPS listener/rules only
  when an explicit create flag is approved.
- `deploy/aws/services.yml` creates separate frontend, API, and worker Fargate
  task definitions/services from immutable image digest parameters.
- Public/private subnet IDs, VPC, domain, certificate, region context, image
  digests, task sizes, desired counts, provider model, and external data paths
  remain environment deployment inputs.
- MongoDB Atlas and managed Redis are external approved dependencies. The
  templates do not guess a Redis product or create unsafe public data stores.

## 13. Deployment and Rollback

1. Validate code and build images once.
2. Tag both images with the commit SHA and record their digests.
3. Apply the safe index step.
4. Deploy the exact digests to staging.
5. Run staging smoke tests.
6. Require production environment approval.
7. Promote the same digests to production task definitions.
8. Run production smoke tests and monitor.

Rollback registers or selects task definitions using the previously recorded
frontend and backend image digests, updates frontend/API/worker services, waits
for stability, and reruns smoke tests. Rollback never rebuilds an image.

## 14. Safe Deferrals

The deployment does not require Phase 8 Admin UI, Phase 9 encrypted history,
prompt-cache/replay implementation, attachments, email delivery, advanced
reporting, or full observability tooling. The known interrupted Groq usage
limitation remains fail closed and unchanged.

## 15. Readiness Gate

Deployment is ready only when containers, worker separation, index deployment,
AWS infrastructure definitions, CI/CD, secret injection, health checks,
staging smoke tests, same-digest ECS promotion, rollback verification, public
HTTPS, worker/accounting evidence, and 15–30 minute observation all pass for
the current Git SHA. Local or historical evidence cannot replace current
deployed evidence.

## 16. Cost-Controlled ECS Demo Operations

For expected portfolio/interview traffic of approximately 0–10 occasional
users, the active public ECS deployment uses one 256 CPU/512 MiB task for each
of frontend, API, and worker, no autoscaling, one ALB, one NAT Gateway, and
seven-day logs. Reviewed `soft-stop`, `deep-stop`, `soft-start`, and
`deep-start` commands control idle cost. Deep stop requires a validated ignored
recovery snapshot before any mutation and preserves ECR, target groups, ACM,
Route 53, and task-definition recovery metadata.

The superseded Lightsail workflow and executable runtime scripts were removed
after a repository reference scan confirmed that no active CI, ECS release, or
recovery procedure depended on them. `deploy/lightsail/README.md` preserves the
historical decision and Git references without providing a second executable
release path. Lightsail must not replace ECS without a new approved
architecture decision and complete canary evidence.
