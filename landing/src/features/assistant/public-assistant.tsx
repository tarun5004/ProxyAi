"use client";

import { FormEvent, useState } from "react";

type AssistantReply = {
    answer: string;
    refused: boolean;
    sources: Array<{ title: string; section: string }>;
};

export function PublicAssistant() {
    const [isOpen, setIsOpen] = useState(false);
    const [question, setQuestion] = useState("");
    const [reply, setReply] = useState<AssistantReply | null>(null);
    const [error, setError] = useState("");
    const [isLoading, setIsLoading] = useState(false);

    async function askQuestion(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const cleanQuestion = question.trim();
        if (cleanQuestion.length < 3 || isLoading) return;

        setIsLoading(true);
        setError("");
        setReply(null);

        try {
            // A relative URL keeps production same-origin behind CloudFront.
            const response = await fetch("/assistant/query", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ question: cleanQuestion }),
            });
            if (!response.ok) throw new Error("assistant unavailable");
            setReply(await response.json() as AssistantReply);
        } catch {
            setError("The project assistant is temporarily unavailable. Please try again.");
        } finally {
            setIsLoading(false);
        }
    }

    return (
        <div className="fixed right-4 bottom-4 z-50 sm:right-6 sm:bottom-6">
            {isOpen ? (
                <section
                    aria-label="ProxiAI project assistant"
                    className="mb-3 flex max-h-[min(620px,calc(100dvh-7rem))] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-soft"
                >
                    <header className="flex items-start justify-between border-b border-line bg-ink-950 px-5 py-4 text-white">
                        <div>
                            <p className="font-semibold">Ask ProxiAI</p>
                            <p className="mt-1 text-xs text-white/70">Public architecture knowledge only</p>
                        </div>
                        <button
                            type="button"
                            aria-label="Close assistant"
                            onClick={() => setIsOpen(false)}
                            className="grid size-10 place-items-center rounded-lg text-xl hover:bg-white/10"
                        >
                            ×
                        </button>
                    </header>

                    <div className="min-h-40 flex-1 overflow-y-auto px-5 py-4 text-sm leading-6 text-ink-800" aria-live="polite">
                        {!reply && !error && !isLoading ? (
                            <p>Ask about architecture, tenant isolation, policy controls, encryption, or AWS deployment.</p>
                        ) : null}
                        {isLoading ? <p>Checking the public project knowledge…</p> : null}
                        {error ? <p className="text-red-700">{error}</p> : null}
                        {reply ? (
                            <div>
                                <p>{reply.answer}</p>
                                {reply.sources.length > 0 ? (
                                    <p className="mt-4 text-xs text-ink-600">
                                        Sources: {reply.sources.map((source) => source.title).join(", ")}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </div>

                    <form onSubmit={askQuestion} className="border-t border-line p-4">
                        <label htmlFor="assistant-question" className="sr-only">Question about ProxiAI</label>
                        <textarea
                            id="assistant-question"
                            value={question}
                            onChange={(event) => setQuestion(event.target.value)}
                            maxLength={500}
                            rows={3}
                            placeholder="How does tenant isolation work?"
                            className="w-full resize-none rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-brand-500"
                        />
                        <button
                            type="submit"
                            disabled={question.trim().length < 3 || isLoading}
                            className="mt-3 min-h-11 w-full rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Send question
                        </button>
                    </form>
                </section>
            ) : null}

            <button
                type="button"
                onClick={() => setIsOpen((current) => !current)}
                aria-expanded={isOpen}
                className="ml-auto flex min-h-12 items-center gap-2 rounded-full bg-ink-950 px-5 text-sm font-semibold text-white shadow-soft hover:bg-brand-700"
            >
                <span aria-hidden="true">✦</span>
                Ask ProxiAI
            </button>
        </div>
    );
}
