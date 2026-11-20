import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const templateUrl = new URL(
    "../deploy/aws/serverless/async.yml",
    import.meta.url,
);
const runtimeTemplateUrl = new URL(
    "../deploy/aws/serverless/runtime.yml",
    import.meta.url,
);

test("serverless async template defines bounded SQS and Lambda wiring", async () => {
    const template = await readFile(templateUrl, "utf8");
    const runtimeTemplate = await readFile(runtimeTemplateUrl, "utf8");
    const mainQueues = [
        "billing-queue",
        "analytics-queue",
        "anomaly-queue",
        "health-check-queue",
        "enqueue-recovery-queue",
    ];

    for (const queueName of mainQueues) {
        assert.match(template, new RegExp(`QueueName: ${queueName}\\r?$`, "m"));
        assert.match(
            template,
            new RegExp(`QueueName: ${queueName}-dlq\\r?$`, "m"),
        );
    }

    assert.equal(count(template, "Type: AWS::SQS::Queue"), 10);
    assert.equal(count(template, "Type: AWS::Lambda::EventSourceMapping"), 0);
    assert.equal(
        count(runtimeTemplate, "Type: AWS::Lambda::EventSourceMapping"),
        5,
    );
    assert.equal(count(template, "maxReceiveCount: 3"), 5);
    assert.equal(count(runtimeTemplate, "ReportBatchItemFailures"), 5);
    assert.equal(count(runtimeTemplate, "MaximumConcurrency: 2"), 5);
    assert.equal(template.includes("AWS::ElastiCache"), false);
    assert.equal(template.includes("AWS::EC2::NatGateway"), false);
    assert.equal(template.includes("AWS::ElasticLoadBalancingV2"), false);
});

function count(value, search) {
    return value.split(search).length - 1;
}
