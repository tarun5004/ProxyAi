const surfaces = [
    { name: "Chat workspace", description: "Sign in to your organisation to open a conversation and receive a streamed AI reply. ProxiAI checks the message before it reaches the provider." },
    { name: "Policy inspector", description: "See the allow, mask, or block decision, risk score, detected categories, and routing details the chat API returns." },
    { name: "Admin operations", description: "Review policy, retention, request evidence, usage and alerts. The sample demo lets you try changes without touching live data." },
] as const;

export function ProductDetails() {
    return (
        <section className="mx-auto grid w-full max-w-295 gap-10 px-6 py-14 lg:grid-cols-2 lg:px-8" aria-labelledby="surfaces-heading">
            <div>
                <p className="text-xs font-semibold tracking-wider text-brand-dark uppercase">Product preview</p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight" id="surfaces-heading">Explore the workspace</h2>
                <div className="mt-5 grid gap-3">
                    {surfaces.map(({ name, description }) => (
                        <details className="group rounded-xl border border-border-default bg-surface p-4" key={name}>
                            <summary className="cursor-pointer font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-brand">{name}</summary>
                            <p className="mt-2 text-sm leading-6 text-text-soft">{description}</p>
                        </details>
                    ))}
                </div>
            </div>
            <article className="rounded-2xl border border-border-default bg-surface-green p-6 sm:p-8" id="deployment" aria-labelledby="deployment-heading">
                <p className="text-xs font-semibold tracking-wider text-brand-dark uppercase">Deployment and reliability</p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight" id="deployment-heading">How the live demo runs on AWS</h2>
                <ul className="mt-4 space-y-3 text-sm leading-6 text-text-soft">
                    <li><strong className="text-text-primary">Traffic:</strong> API Gateway routes pages, API requests, and assistant questions to separate Lambda functions in Mumbai. S3 serves versioned frontend assets.</li>
                    <li><strong className="text-text-primary">Data:</strong> MongoDB Atlas stores tenant data. DynamoDB tracks short-lived request controls and a separate assistant budget.</li>
                    <li><strong className="text-text-primary">Recovery:</strong> SQS and a worker Lambda keep billing and analytics off the interactive request path. Failed jobs can move to dead-letter queues; CloudWatch holds operational logs.</li>
                </ul>
            </article>
        </section>
    );
}
