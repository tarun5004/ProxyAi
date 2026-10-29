import {
    FakeProviderAdapter,
    FAKE_PROVIDER_DEFAULT_MODEL,
} from "../features/providers/fake-provider.adapter.js";
import {
    completeWithOrderedFallback,
    type ProviderFallbackEvent,
} from "../features/providers/provider-fallback.js";
import { ProviderCircuitBreaker } from "../features/providers/provider-circuit-breaker.js";
import { processPiiPromptImmutably } from "../features/pii/pii-prompt-processor.js";
import { calculatePiiRisk } from "../features/pii/pii-risk-scorer.js";
import {
    evaluateAllow,
    evaluateAllowWithMask,
    evaluateBlock,
} from "../features/policy/policy-evaluator.js";
import type { PolicyDecision } from "../features/policy/policy.types.js";
import type {
    CompletionRequest,
    ProviderErrorCategory,
} from "../features/providers/provider.types.js";
import { EVALUATION_CASES } from "./evaluation.cases.js";
import type {
    EvaluationAssertion,
    EvaluationCase,
    EvaluationCaseResult,
    EvaluationObservedProviderCallBehavior,
    EvaluationReport,
} from "./evaluation.types.js";

class CapturingFakeProviderAdapter extends FakeProviderAdapter {
    public lastRequest: CompletionRequest | undefined;

    public override async complete(
        request: CompletionRequest,
    ) {
        this.lastRequest = request;
        return super.complete(request);
    }
}

export async function runEvaluationSuite(
    cases: readonly EvaluationCase[] = EVALUATION_CASES,
): Promise<EvaluationReport> {
    const results = [];

    for (const evaluationCase of cases) {
        results.push(await runEvaluationCase(evaluationCase));
    }

    const report = {
        suite: "proxiai-llm-regression" as const,
        version: 1 as const,
        executionMode: "fake" as const,
        reportSafe: true as const,
        total: results.length,
        passed: results.filter((result) => result.passed).length,
        failed: results.filter((result) => !result.passed).length,
        cases: Object.freeze(results),
    };

    assertSafeEvaluationReport(report, cases);
    return Object.freeze(report);
}

export function assertSafeEvaluationReport(
    report: EvaluationReport,
    cases: readonly EvaluationCase[],
): void {
    const serializedReport = JSON.stringify(report);

    for (const evaluationCase of cases) {
        if (serializedReport.includes(evaluationCase.input.prompt)) {
            throw new Error("Evaluation report contains a case input.");
        }
    }
}

async function runEvaluationCase(
    evaluationCase: EvaluationCase,
): Promise<EvaluationCaseResult> {
    const pii = processPiiPromptImmutably({
        prompt: evaluationCase.input.prompt,
    });
    const risk = calculatePiiRisk(pii.classification);
    const decision = evaluatePolicy({
        pii,
        risk,
        budget: {
            monthlyBudgetTokens: 10_000,
            usedTokens: evaluationCase.input.budgetExceeded === true
                ? 10_000
                : 0,
            remainingTokens: evaluationCase.input.budgetExceeded === true
                ? 0
                : 10_000,
            remainingPercent: evaluationCase.input.budgetExceeded === true
                ? 0
                : 100,
            exceeded: evaluationCase.input.budgetExceeded === true,
        },
        thresholds: {
            maskThreshold: evaluationCase.input.maskThreshold,
            blockThreshold: evaluationCase.input.blockThreshold,
            maxOutputTokensPerRequest: 256,
        },
    });
    const adapter = new CapturingFakeProviderAdapter({
        mode: evaluationCase.fakeProviderMode ?? "success",
    });
    const events: ProviderFallbackEvent[] = [];
    let providerErrorCategory: ProviderErrorCategory | undefined;

    if (decision.action !== "BLOCK") {
        const providerPrompt = decision.action === "ALLOW_WITH_MASK"
            ? decision.providerPrompt
            : evaluationCase.input.prompt;

        try {
            await completeWithOrderedFallback(
                {
                    requestId: `evaluation:${evaluationCase.id}`,
                    messages: [{ role: "user", content: providerPrompt }],
                    maxOutputTokens: 256,
                },
                [{ adapter, model: FAKE_PROVIDER_DEFAULT_MODEL }],
                {
                    circuitBreaker: new ProviderCircuitBreaker({
                        policy: {
                            failureThreshold: 100,
                            cooldownMs: 1_000,
                            halfOpenMaxTrials: 1,
                        },
                    }),
                    retryPolicy: {
                        maxAttempts: 1,
                        baseDelayMs: 0,
                        maxDelayMs: 0,
                        maxJitterMs: 0,
                    },
                    calculateJitterMs: () => 0,
                    sleep: async () => undefined,
                    recordEvent: (event) => events.push(event),
                },
            );
        } catch (error: unknown) {
            providerErrorCategory = readProviderErrorCategory(
                error,
                events,
            );
        }
    }

    const providerCallCount = adapter.getCallCount();
    const providerCallBehavior: EvaluationObservedProviderCallBehavior = providerCallCount === 0
        ? "none"
        : providerCallCount === 1
            ? "exactly_one"
            : "unexpected";
    const maskedPromptSent = decision.action === "ALLOW_WITH_MASK"
        && adapter.lastRequest?.messages.at(-1)?.content
            === decision.providerPrompt;
    const actual = {
        policyAction: decision.action,
        providerCallCount,
        providerCallBehavior,
        ...(providerErrorCategory === undefined
            ? {}
            : { providerErrorCategory }),
        maskedPromptSent,
    };
    const assertions = evaluationCase.assertions.map((assertion) =>
        evaluateAssertion(assertion, evaluationCase, decision, actual),
    );
    const failedAssertion = assertions.find((assertion) => !assertion.passed);

    return {
        id: evaluationCase.id,
        category: evaluationCase.category,
        passed: failedAssertion === undefined,
        expected: evaluationCase.expected,
        actual,
        assertions: Object.freeze(assertions),
        ...(failedAssertion === undefined
            ? {}
            : { failureReason: `Assertion failed: ${failedAssertion.assertion}` }),
    };
}

function evaluatePolicy(input: Parameters<typeof evaluateBlock>[0]): PolicyDecision {
    return evaluateBlock(input)
        ?? evaluateAllowWithMask(input)
        ?? evaluateAllow(input)
        ?? (() => {
            throw new Error("Evaluation policy did not produce a decision.");
        })();
}

function evaluateAssertion(
    assertion: EvaluationAssertion,
    evaluationCase: EvaluationCase,
    decision: PolicyDecision,
    actual: {
        readonly policyAction: PolicyDecision["action"];
        readonly providerCallBehavior: EvaluationObservedProviderCallBehavior;
        readonly providerErrorCategory?: ProviderErrorCategory;
        readonly maskedPromptSent: boolean;
    },
) {
    if (assertion === "policy_action") {
        return { assertion, passed: actual.policyAction === evaluationCase.expected.policyAction };
    }

    if (assertion === "provider_call_behavior") {
        return {
            assertion,
            passed: actual.providerCallBehavior
                === evaluationCase.expected.providerCallBehavior,
        };
    }

    if (assertion === "masked_prompt_egress") {
        return { assertion, passed: actual.maskedPromptSent };
    }

    if (assertion === "provider_error_category") {
        return {
            assertion,
            passed: actual.providerErrorCategory
                === evaluationCase.expected.providerErrorCategory,
        };
    }

    return {
        assertion,
        passed: decision.action !== "BLOCK"
            && actual.providerCallBehavior === "exactly_one",
        heuristic: true as const,
    };
}

function readProviderErrorCategory(
    error: unknown,
    events: readonly ProviderFallbackEvent[],
): ProviderErrorCategory | undefined {
    const event = [...events].reverse().find(
        (candidate) => candidate.type === "provider.fallback_candidate_failed"
            && candidate.errorCategory !== undefined,
    );

    if (event?.errorCategory !== undefined) {
        return event.errorCategory;
    }

    if (isProviderErrorLike(error)) {
        return error.category;
    }

    return undefined;
}

function isProviderErrorLike(
    error: unknown,
): error is { readonly category: ProviderErrorCategory } {
    return typeof error === "object"
        && error !== null
        && "category" in error
        && typeof error.category === "string";
}