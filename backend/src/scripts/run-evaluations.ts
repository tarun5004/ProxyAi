import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runEvaluationSuite } from "../evaluation/evaluation.runner.js";

if (process.argv.includes("--live")) {
    throw new Error(
        "Live-provider evaluations are not part of the deterministic suite.",
    );
}

const reportPath = process.argv.find((argument) =>
    argument.startsWith("--report="),
)?.slice("--report=".length)
    ?? "reports/evaluation-report.json";
const report = await runEvaluationSuite();
const absoluteReportPath = resolve(process.cwd(), reportPath);

await mkdir(resolve(absoluteReportPath, ".."), { recursive: true });
await writeFile(
    absoluteReportPath,
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
);

console.log(
    `LLM evaluation: ${report.passed}/${report.total} passed `
    + `(mode=${report.executionMode})`,
);

for (const evaluationCase of report.cases) {
    if (!evaluationCase.passed) {
        console.error(`${evaluationCase.id}: ${evaluationCase.failureReason}`);
    }
}

console.log(`Report: ${reportPath}`);

if (report.failed > 0) {
    process.exitCode = 1;
}