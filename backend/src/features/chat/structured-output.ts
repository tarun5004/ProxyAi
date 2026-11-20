import { z } from "zod";

const structuredOutputFieldTypeSchema = z.enum([
    "string",
    "number",
    "boolean",
]);

export const structuredOutputSchema = z.strictObject({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
    fields: z.record(
        z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
        structuredOutputFieldTypeSchema,
    ).refine(
        (fields) => Object.keys(fields).length >= 1
            && Object.keys(fields).length <= 12,
        "Structured output schemas must contain 1 to 12 fields.",
    ),
}).describe("A bounded flat JSON object schema for provider output.");

export type StructuredOutputSchema = z.infer<
    typeof structuredOutputSchema
>;

export type StructuredOutputValidationResult =
    | {
        readonly success: true;
        readonly value: Record<string, unknown>;
    }
    | {
        readonly success: false;
        readonly reason: "INVALID_JSON" | "SCHEMA_MISMATCH";
    };

export function validateStructuredOutput(
    outputText: string,
    schema: StructuredOutputSchema,
): StructuredOutputValidationResult {
    let parsed: unknown;

    try {
        parsed = JSON.parse(outputText);
    } catch {
        return { success: false, reason: "INVALID_JSON" };
    }

    const result = createStructuredOutputValidator(schema).safeParse(parsed);

    if (!result.success) {
        return { success: false, reason: "SCHEMA_MISMATCH" };
    }

    return { success: true, value: result.data };
}

export function createStructuredOutputInstruction(
    schema: StructuredOutputSchema,
): string {
    return [
        "Return only one valid JSON object.",
        "Do not use Markdown fences or explanatory text.",
        `Match the requested schema ${JSON.stringify(schema.name)}:`,
        JSON.stringify(schema.fields),
    ].join(" ");
}

function createStructuredOutputValidator(
    schema: StructuredOutputSchema,
): z.ZodType<Record<string, unknown>> {
    const shape = Object.fromEntries(
        Object.entries(schema.fields).map(([fieldName, fieldType]) => [
            fieldName,
            fieldType === "string"
                ? z.string()
                : fieldType === "number"
                    ? z.number()
                    : z.boolean(),
        ]),
    ) as z.ZodRawShape;

    return z.strictObject(shape) as z.ZodType<Record<string, unknown>>;
}
