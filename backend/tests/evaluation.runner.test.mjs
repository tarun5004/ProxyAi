import assert from "node:assert/strict";
import test from "node:test";

const { EVALUATION_CASES } = await import(
    "../dist/evaluation/evaluation.cases.js"
);
const { assertSafeEvaluationReport, runEvaluationSuite } = await import(
    "../dist/evaluation/evaluation.runner.js"
);

test("deterministic evaluation cases pass with safe results", async () => {
    const report = await runEvaluationSuite();

    assert.equal(report.failed, 0);
    assert.equal(report.passed, EVALUATION_CASES.length);
    assert.equal(report.reportSafe, true);
    assert.equal(JSON.stringify(report).includes("ada@example.com"), false);
    assert.equal(JSON.stringify(report).includes("gsk_"), false);
});

test("BLOCK cases make zero provider calls", async () => {
    const report = await runEvaluationSuite(
        EVALUATION_CASES.filter((evaluationCase) =>
            evaluationCase.expected.policyAction === "BLOCK",
        ),
    );

    assert.equal(report.failed, 0);
    assert.equal(report.cases[0].actual.providerCallCount, 0);
});

test("masked cases verify sanitized provider egress", async () => {
    const report = await runEvaluationSuite(
        EVALUATION_CASES.filter((evaluationCase) =>
            evaluationCase.expected.policyAction === "ALLOW_WITH_MASK",
        ),
    );

    assert.equal(report.failed, 0);
    assert.equal(
        report.cases.every((evaluationCase) =>
            evaluationCase.actual.maskedPromptSent,
        ),
        true,
    );
});

test("incorrect expectations produce a failing case", async () => {
    const incorrectCase = {
        ...EVALUATION_CASES[0],
        id: "deliberately-incorrect-expectation",
        expected: {
            ...EVALUATION_CASES[0].expected,
            policyAction: "BLOCK",
        },
    };
    const report = await runEvaluationSuite([incorrectCase]);

    assert.equal(report.failed, 1);
    assert.match(report.cases[0].failureReason, /policy_action/);
});

test("report safety rejects a report containing a raw case input", () => {
    const unsafeReport = {
        suite: "proxiai-llm-regression",
        version: 1,
        executionMode: "fake",
        reportSafe: true,
        total: 0,
        passed: 0,
        failed: 0,
        cases: [],
        leakedInput: EVALUATION_CASES[0].input.prompt,
    };

    assert.throws(
        () => assertSafeEvaluationReport(unsafeReport, EVALUATION_CASES),
        /contains a case input/,
    );
});