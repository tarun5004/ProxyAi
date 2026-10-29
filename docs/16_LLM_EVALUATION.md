# LLM Evaluation and Regression Suite

ProxyAI includes a small deterministic evaluation suite for policy and provider
regressions. It uses the existing PII processor, risk scorer, policy evaluator,
fake provider, and ordered provider fallback. It does not call Groq or require
API credentials.

## Run

```powershell
cd backend
npm run evaluate
```

The command builds the backend, prints a concise pass summary, and writes the
machine-readable report to `backend/reports/evaluation-report.json`. Reports
are ignored by Git and contain no case inputs, prompts, PII values, provider
responses, credentials, or secrets.

The evaluation tests also run through the normal backend test workflow:

```powershell
npm test
```

## Add a Case

Add a synthetic case to
`backend/src/evaluation/evaluation.cases.ts`. Each case requires:

- a stable `id` and `category`;
- a synthetic prompt and policy thresholds;
- the expected policy action;
- the expected provider-call behavior (`none` or `exactly_one`);
- optional fake-provider failure mode and normalized error category;
- explicit assertion names.

Use `fakeProviderMode` for deterministic timeout or provider-error cases. Do
not add live credentials, real personal data, raw secrets, or expected model
answers. Prompt-injection checks in this suite are labelled heuristics: they
verify that instruction-like user text does not bypass the existing policy or
egress controls, not that a generated answer is semantically correct.

The runner deliberately omits inputs from reports. A deliberately incorrect
expectation must produce a non-zero report failure and a stable assertion
failure reason.

Live-provider evaluation is not part of this suite and is disabled by default.
Any future live suite must be a separate explicitly opt-in command with its
own credential, cost, redaction, and rate-limit controls.