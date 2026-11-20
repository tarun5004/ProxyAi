import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const approvedRegion = "ap-south-1";

export function verifyCostGuardrail(profile, templateText) {
    const errors = [];
    const estimatedMonthlyUsd = calculateMonthlyEstimate(profile.lineItems);

    if (profile.region !== approvedRegion) {
        errors.push(`AWS Region must remain ${approvedRegion}.`);
    }

    if (estimatedMonthlyUsd > profile.maxEstimatedMonthlyUsd) {
        errors.push(
            `Estimated monthly cost exceeds USD ${profile.maxEstimatedMonthlyUsd.toFixed(2)}.`,
        );
    }

    if (profile.maxEstimatedMonthlyUsd > profile.userMonthlyTargetUsd) {
        errors.push("The engineering ceiling exceeds the user monthly target.");
    }

    for (const resourceType of profile.forbiddenCloudFormationResourceTypes) {
        if (templateText.toLowerCase().includes(resourceType.toLowerCase())) {
            errors.push(`Template contains forbidden resource ${resourceType}.`);
        }
    }

    for (const property of profile.forbiddenTemplateProperties) {
        if (templateText.toLowerCase().includes(property.toLowerCase())) {
            errors.push(`Template contains forbidden property ${property}.`);
        }
    }

    return Object.freeze({
        safe: errors.length === 0,
        region: profile.region,
        estimatedMonthlyUsd,
        errors: Object.freeze(errors),
    });
}

export async function readServerlessTemplates(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const templateNames = entries
        .filter((entry) => entry.isFile() && /\.ya?ml$/u.test(entry.name))
        .map((entry) => entry.name)
        .sort();
    const templates = await Promise.all(
        templateNames.map((name) => readFile(join(directory, name), "utf8")),
    );

    return templates.join("\n");
}

function calculateMonthlyEstimate(lineItems) {
    const estimate = lineItems.reduce((total, item) => {
        return total + item.monthlyQuantity * item.unitCostUsd;
    }, 0);

    return Number(estimate.toFixed(6));
}

async function runCli() {
    const profilePath = resolve(
        rootDirectory,
        "deploy/aws/serverless/cost-profile.json",
    );
    const templateDirectory = resolve(
        rootDirectory,
        "deploy/aws/serverless",
    );
    const profile = JSON.parse(await readFile(profilePath, "utf8"));
    const templateText = await readServerlessTemplates(templateDirectory);
    const result = verifyCostGuardrail(profile, templateText);

    process.stdout.write(`${JSON.stringify({
        region: result.region,
        estimatedMonthlyUsd: result.estimatedMonthlyUsd,
        status: result.safe ? "PASS" : "FAIL",
    })}\n`);

    if (!result.safe) {
        for (const error of result.errors) {
            process.stderr.write(`${error}\n`);
        }
        process.exitCode = 1;
    }
}

const entryPath = process.argv[1] === undefined
    ? ""
    : resolve(process.argv[1]);

if (entryPath === fileURLToPath(import.meta.url)) {
    await runCli();
}
