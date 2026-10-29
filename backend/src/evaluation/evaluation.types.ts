import type { FakeProviderMode } from "../features/providers/fake-provider.adapter.js";
import type {
    PolicyAction,
} from "../features/policy/policy.types.js";
import type { ProviderErrorCategory } from "../features/providers/provider.types.js";

export const EVALUATION_ASSERTIONS = [
    "policy_action",
    "provider_call_behavior",
    "masked_prompt_egress",
    "provider_error_category",
    "heuristic_prompt_injection_is_not_privileged",
] as const;

export type EvaluationAssertion = (typeof EVALUATION_ASSERTIONS)[number];
export type EvaluationProviderCallBehavior = "none" | "exactly_one";
export type EvaluationObservedProviderCallBehavior =
    | EvaluationProviderCallBehavior
    | "unexpected";

export interface EvaluationCase {
    readonly id: string;
    readonly category: string;
    readonly input: {
        readonly prompt: string;
        readonly maskThreshold: number;
        readonly blockThreshold: number;
        readonly budgetExceeded?: boolean;
    };
    readonly fakeProviderMode?: FakeProviderMode;
    readonly expected: {
        readonly policyAction: PolicyAction;
        readonly providerCallBehavior: EvaluationProviderCallBehavior;
        readonly providerErrorCategory?: ProviderErrorCategory;
    };
    readonly assertions: readonly EvaluationAssertion[];
}

export interface EvaluationAssertionResult {
    readonly assertion: EvaluationAssertion;
    readonly passed: boolean;
    readonly heuristic?: true;
}

export interface EvaluationCaseResult {
    readonly id: string;
    readonly category: string;
    readonly passed: boolean;
    readonly expected: {
        readonly policyAction: PolicyAction;
        readonly providerCallBehavior: EvaluationProviderCallBehavior;
        readonly providerErrorCategory?: ProviderErrorCategory;
    };
    readonly actual: {
        readonly policyAction: PolicyAction;
        readonly providerCallCount: number;
        readonly providerCallBehavior: EvaluationObservedProviderCallBehavior;
        readonly providerErrorCategory?: ProviderErrorCategory;
        readonly maskedPromptSent: boolean;
    };
    readonly assertions: readonly EvaluationAssertionResult[];
    readonly failureReason?: string;
}

export interface EvaluationReport {
    readonly suite: "proxiai-llm-regression";
    readonly version: 1;
    readonly executionMode: "fake";
    readonly reportSafe: true;
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly cases: readonly EvaluationCaseResult[];
}