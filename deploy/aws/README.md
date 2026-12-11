# ProxiAI AWS Deployment

Phase 13 uses a request-driven serverless architecture in `ap-south-1`. The
older ECS templates and power scripts remain historical architecture evidence;
they are not the active recruiter-demo deployment path.

## Active architecture

- private S3 plus CloudFront for the landing site;
- image-based Next.js Lambda plus CloudFront for the application;
- same-origin `/api/*`, `/health/*`, and `/assistant/*` proxy behaviors;
- API Gateway plus an image-based Node.js API Lambda;
- SQS queues, DLQs, and an image-based worker Lambda;
- DynamoDB on-demand tables for short-lived control and assistant budget state;
- a separate image-based Python FastAPI/LangGraph assistant Lambda;
- MongoDB Atlas for tenant application data;
- Secrets Manager for protected runtime values.

The active templates intentionally create no NAT Gateway, ALB, ECS service,
EC2 instance, ElastiCache cluster, provisioned DynamoDB capacity, or
provisioned Lambda concurrency.

## Deployment order

1. Deploy `registry.yml` once to create immutable ECR repositories.
2. Build and push backend API, worker, assistant, and frontend images using
   immutable tags.
3. Deploy `serverless/async.yml` for queues and DLQs.
4. Upload runtime secrets with `serverless/upload-runtime-secret.mjs`. The
   helper reads protected local environment input and never prints values.
5. Deploy `serverless/assistant.yml`.
6. Deploy `serverless/runtime.yml` with async-stack queue outputs.
7. Deploy `serverless/frontend.yml` with API and assistant origins.
8. Upload `landing/out` to the private landing bucket and invalidate CloudFront.
9. Run one controlled live assistant call and the credential-backed public
   admin smoke checks.

GitHub Actions mirrors this order through manual OIDC deployment in
`.github/workflows/deploy.yml`. Local/manual deployment is retained because the
repository owner currently cannot rely on GitHub Actions execution.

## Protected inputs

The runtime secret contains only approved backend values such as MongoDB,
JWT/rate-limit, provider, and message-encryption settings. The public demo
password is supplied separately as `PROXIAI_DEMO_ADMIN_PASSWORD`; it is used to
provision the fixed Atlas user and authenticate the deployment smoke test.
Share it separately with reviewers; never include it in a frontend build.

Never pass protected values through CloudFormation parameters, Docker build
arguments, committed environment files, command output, or logs.

### API Gateway fallback: static frontend assets

When the existing API Gateway router serves the workspace, its frontend Lambda
should serve pages but not Next.js build chunks. Build the frontend image
with `--build-arg FRONTEND_ASSET_ORIGIN=https://<assets-bucket>.s3.ap-south-1.amazonaws.com/releases/<revision>`.
Extract `/app/.next/static` from that image and sync only its contents to
`s3://<assets-bucket>/releases/<revision>/_next/static/` before updating Lambda.
Use a dedicated bucket with HTTPS-only anonymous `s3:GetObject` restricted to
`releases/*/_next/static/*`, no public listing or writes, and GET/HEAD CORS
for the router origin. Keep the previous release files for rollback.
Never upload the entire `.next` directory, server output, or environment files.

The passwordless five-minute sample demo is at `/demo-admin`. Credentialed
live read-only access remains at `/demo-admin?mode=live`; only the live flow
waits for backend readiness after serverless inactivity.

The live frontend home also serves the consolidated landing content and the
public `Ask ProxiAI` widget. Do not deploy `landing/out` separately for this
fallback. Keep `/assistant/*` mapped to the existing assistant Lambda; the
widget calls `POST /assistant/query` only when a visitor submits a question.
The fallback `$default` stage throttles `ANY /assistant/{proxy+}` to one
request per second, with a burst of two. Keep the assistant's daily model-call
budget enabled; the throttle is a best-effort request limit, not a spend cap.

## Scale-to-zero and limits

No Lambda function has provisioned concurrency, so compute can scale to zero.
Reserved concurrency is an optional template parameter and defaults to zero.
The current new-account regional concurrency quota is 10 and AWS requires that
capacity to remain unreserved. Until the quota is raised, the deployment is
bounded by API Gateway throttles, SQS event-source maximum concurrency,
application request budgets, and the regional account quota.

For this low-traffic demo, check actual SQS usage in AWS Free Tier in
addition to the repo estimate. Lambda event-source mappings poll even when
queues are empty. Do not disable those mappings on the live demo without
accounting for delayed billing, analytics, and recovery jobs.

The conservative cost contract is stored in
`serverless/cost-profile.json`. Its current estimate is USD 2.571673 per month
before Free Tier or promotional credits. AWS Budget alarms are warnings, not a
hard spending cap. ECR retains only five tagged releases per image family, and
noncurrent landing object versions expire after seven days.

## Health and failure behavior

- `/health/live` proves the API HTTP listener is active.
- `/health/ready` becomes HTTP 200 only after required runtime dependencies are
  ready.
- AWS Lambda Web Adapter waits for `/health/ready`, preventing the first Lambda
  request from reaching partially initialized business routes.
- protected API routes fail closed while dependencies are unavailable;
- SQS consumers use bounded retries, DLQs, partial batch responses, and
  idempotent processing;
- encryption failure never falls back to plaintext.

## Release verification

Before a release, run backend, frontend, landing, and assistant tests; lint,
typecheck, builds, coverage, isolated integration, Docker builds, container
contracts, CloudFormation validation, cost contracts, deployment contracts,
and `git diff --check`. Keep local/mocked evidence separate from live AWS and
provider evidence.

## Historical ECS evidence

`foundation.yml`, `services.yml`, `demo-power.ps1`, and related ECS files are
retained only to explain the earlier architecture and migration decisions. Do
not start or recreate ECS, ALB, NAT, or always-on worker resources for the
Phase 13 recruiter demo.
