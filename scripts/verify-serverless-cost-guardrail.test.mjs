import assert from "node:assert/strict";
import test from "node:test";

import { verifyCostGuardrail } from "./verify-serverless-cost-guardrail.mjs";

const safeProfile = {
    region: "ap-south-1",
    maxEstimatedMonthlyUsd: 3,
    userMonthlyTargetUsd: 5,
    lineItems: [
        {
            name: "api-gateway",
            monthlyQuantity: 1_000,
            unitCostUsd: 0.0000035,
        },
        {
            name: "contingency",
            monthlyQuantity: 1,
            unitCostUsd: 1,
        },
    ],
    forbiddenCloudFormationResourceTypes: [
        "AWS::EC2::NatGateway",
        "AWS::ElasticLoadBalancingV2::LoadBalancer",
        "AWS::ECS::Service",
        "AWS::EC2::Instance",
        "AWS::ElastiCache::",
        "AWS::DocDB::",
        "AWS::OpenSearchService::",
    ],
    forbiddenTemplateProperties: [
        "ProvisionedConcurrencyConfig",
        "ProvisionedThroughput",
    ],
};

test("accepts the approved region, estimate, and scale-to-zero template", () => {
    const result = verifyCostGuardrail(
        safeProfile,
        "Type: AWS::Lambda::Function\nBillingMode: PAY_PER_REQUEST",
    );

    assert.equal(result.safe, true);
    assert.equal(result.region, "ap-south-1");
    assert.equal(result.estimatedMonthlyUsd, 1.0035);
    assert.deepEqual(result.errors, []);
});

test("rejects a cost estimate above the approved three-dollar ceiling", () => {
    const result = verifyCostGuardrail(
        {
            ...safeProfile,
            lineItems: [
                {
                    name: "unsafe-cost",
                    monthlyQuantity: 1,
                    unitCostUsd: 3.01,
                },
            ],
        },
        "",
    );

    assert.equal(result.safe, false);
    assert.match(result.errors[0], /USD 3\.00/u);
});

test("rejects deployment outside ap-south-1", () => {
    const result = verifyCostGuardrail(
        { ...safeProfile, region: "us-east-1" },
        "",
    );

    assert.equal(result.safe, false);
    assert.match(result.errors[0], /ap-south-1/u);
});

for (const forbiddenType of safeProfile.forbiddenCloudFormationResourceTypes) {
    test(`rejects forbidden resource family ${forbiddenType}`, () => {
        const result = verifyCostGuardrail(
            safeProfile,
            `Type: ${forbiddenType}`,
        );

        assert.equal(result.safe, false);
        assert.match(result.errors.join(" "), /forbidden resource/u);
    });
}

for (const forbiddenProperty of safeProfile.forbiddenTemplateProperties) {
    test(`rejects forbidden property ${forbiddenProperty}`, () => {
        const result = verifyCostGuardrail(
            safeProfile,
            `${forbiddenProperty}: 1`,
        );

        assert.equal(result.safe, false);
        assert.match(result.errors.join(" "), /forbidden property/u);
    });
}

test("returns only safe cost metadata", () => {
    const serialized = JSON.stringify(verifyCostGuardrail(safeProfile, ""));

    assert.equal(serialized.includes("secret"), false);
    assert.equal(serialized.includes("token"), false);
    assert.equal(serialized.includes("password"), false);
    assert.equal(serialized.includes("uri"), false);
});
