"use client";

import { type FormEvent, useRef, useState } from "react";

const examples = [
    "How does ProxiAI mask sensitive data?",
    "What can I try in the admin demo?",
    "How does the AWS deployment work?",
] as const;

const maxQuestionLength = 500;

type AssistantSource = { title: string; section: string };
type AssistantReply = { answer: string; refused: boolean; sources: AssistantSource[] };

function isAssistantSource(value: unknown): value is AssistantSource {
    return value !== null && typeof value === "object" && "title" in value && typeof value.title === "string"
        && "section" in value && typeof value.section === "string";
}

function isAssistantReply(value: unknown): value is AssistantReply {
    return value !== null && typeof value === "object" && "answer" in value && typeof value.answer === "string"
        && "refused" in value && typeof value.refused === "boolean"
        && "sources" in value && Array.isArray(value.sources) && value.sources.every(isAssistantSource);
}

export function PublicAssistant() {
    const [question, setQuestion] = useState("");
    const [reply, setReply] = useState<AssistantReply>();
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const inFlight = useRef(false);

    async function askQuestion(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const cleanQuestion = question.trim();
        if (inFlight.current || cleanQuestion.length < 3 || cleanQuestion.length > maxQuestionLength) return;

        inFlight.current = true;
        setLoading(true);
        setReply(undefined);
        setError("");

        try {
            const response = await fetch("/assistant/query", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ question: cleanQuestion }),
                signal: AbortSignal.timeout(35000),
            });
            if (response.status === 429) {
                setError("The public assistant has reached a usage limit. Please try again later.");
                return;
            }
            if (!response.ok) throw new Error("Assistant unavailable");
            const result: unknown = await response.json();
            if (!isAssistantReply(result)) throw new Error("Invalid assistant response");
            setReply(result);
        } catch {
            setError("The assistant did not respond. It may be waking up after inactivity. Please try again shortly.");
        } finally {
            inFlight.current = false;
            setLoading(false);
        }
    }

    return (
        <section className="mx-auto max-w-295 scroll-mt-6 px-6 py-12 lg:px-8" id="assistant" aria-labelledby="assistant-heading">
            <div className="grid min-w-0 gap-6 rounded-2xl border border-brand/25 bg-surface-green p-5 sm:p-8 lg:grid-cols-[1fr_1.35fr]">
                <div className="min-w-0">
                    <p className="text-xs font-semibold tracking-wider text-brand-dark uppercase">Public knowledge assistant</p>
                    <h2 className="mt-2 text-3xl font-bold tracking-tight" id="assistant-heading">Ask ProxiAI</h2>
                    <p className="mt-3 text-sm leading-6 text-text-soft">Try retrieval-augmented generation (RAG): ask about ProxiAI and see which public sources support the answer. No login needed. Please do not enter private data.</p>
                    <div className="mt-4 flex flex-wrap gap-2" aria-label="Example questions">
                        {examples.map((example) => (
                            <button className="min-h-10 rounded-lg border border-border-default bg-surface px-3 py-2 text-left text-xs font-medium text-brand-dark hover:border-brand/50 disabled:opacity-60" type="button" disabled={loading} key={example} onClick={() => setQuestion(example)}>{example}</button>
                        ))}
                    </div>
                </div>
                <div className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-5">
                    <form className="grid gap-3" onSubmit={(event) => void askQuestion(event)}>
                        <label className="text-sm font-semibold text-text-primary" htmlFor="assistant-question">Question</label>
                        <textarea className="min-h-20 w-full min-w-0 rounded-lg border border-border-default px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand" id="assistant-question" placeholder="Ask about the architecture, demo or policy controls" value={question} maxLength={maxQuestionLength} minLength={3} onChange={(event) => setQuestion(event.target.value)} disabled={loading} required />
                        <button className="min-h-11 justify-self-start rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-55" type="submit" disabled={loading || question.trim().length < 3}>{loading ? "Looking up sources…" : "Ask question"}</button>
                    </form>
                    <div className="mt-3 text-sm leading-6 wrap-break-word text-text-soft" aria-live="polite">
                        {loading ? <p>Looking up public sources. The first request after inactivity may take longer.</p> : null}
                        {error ? <p className="text-danger" role="alert">{error}</p> : null}
                        {reply ? (
                            <div className="border-t border-border-soft pt-3">
                                <h3 className="font-semibold text-text-primary">{reply.refused ? "No supported answer" : "Answer"}</h3>
                                <p className="mt-1 whitespace-pre-wrap">{reply.answer}</p>
                                {reply.sources.length > 0 ? <>
                                    <h4 className="mt-3 font-semibold text-text-primary">Sources</h4>
                                    <ul className="mt-1 list-disc pl-5">
                                        {reply.sources.map((source) => <li key={`${source.title}/${source.section}`}>{source.title} — {source.section}</li>)}
                                    </ul>
                                </> : null}
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
        </section>
    );
}
