import assert from "node:assert/strict";
import test from "node:test";

const {
    createStructuredOutputInstruction,
    structuredOutputSchema,
    validateStructuredOutput,
} = await import("../dist/features/chat/structured-output.js");

const approvedSchema = {
    name: "ProjectSummary",
    fields: {
        project: "string",
        requestCount: "number",
        safe: "boolean",
    },
};

test("accepts a bounded flat structured-output schema", () => {
    const result = structuredOutputSchema.safeParse(approvedSchema);

    assert.equal(result.success, true);
});

test("rejects invalid schema and field names", () => {
    const invalidSchemaName = structuredOutputSchema.safeParse({
        ...approvedSchema,
        name: "project-summary",
    });
    const invalidFieldName = structuredOutputSchema.safeParse({
        ...approvedSchema,
        fields: { "request-count": "number" },
    });

    assert.equal(invalidSchemaName.success, false);
    assert.equal(invalidFieldName.success, false);
});

test("requires one to twelve structured-output fields", () => {
    const empty = structuredOutputSchema.safeParse({
        name: "Empty",
        fields: {},
    });
    const tooMany = structuredOutputSchema.safeParse({
        name: "TooMany",
        fields: Object.fromEntries(
            Array.from({ length: 13 }, (_entry, index) => [
                `field${index}`,
                "string",
            ]),
        ),
    });

    assert.equal(empty.success, false);
    assert.equal(tooMany.success, false);
});

test("accepts only an exact JSON object matching the requested types", () => {
    const valid = validateStructuredOutput(
        JSON.stringify({
            project: "ProxiAI",
            requestCount: 40,
            safe: true,
        }),
        approvedSchema,
    );
    const wrongType = validateStructuredOutput(
        JSON.stringify({
            project: "ProxiAI",
            requestCount: "40",
            safe: true,
        }),
        approvedSchema,
    );
    const extraField = validateStructuredOutput(
        JSON.stringify({
            project: "ProxiAI",
            requestCount: 40,
            safe: true,
            secret: "not allowed",
        }),
        approvedSchema,
    );

    assert.deepEqual(valid, {
        success: true,
        value: {
            project: "ProxiAI",
            requestCount: 40,
            safe: true,
        },
    });
    assert.deepEqual(wrongType, {
        success: false,
        reason: "SCHEMA_MISMATCH",
    });
    assert.deepEqual(extraField, {
        success: false,
        reason: "SCHEMA_MISMATCH",
    });
});

test("classifies malformed provider output without exposing its content", () => {
    const result = validateStructuredOutput("not-json", approvedSchema);

    assert.deepEqual(result, {
        success: false,
        reason: "INVALID_JSON",
    });
});

test("creates a provider instruction for JSON-only output", () => {
    const instruction = createStructuredOutputInstruction(approvedSchema);

    assert.match(instruction, /Return only one valid JSON object\./);
    assert.match(instruction, /Do not use Markdown fences/);
    assert.match(instruction, /ProjectSummary/);
    assert.match(instruction, /requestCount/);
});
