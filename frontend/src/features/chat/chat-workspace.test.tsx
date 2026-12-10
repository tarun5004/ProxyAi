import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/errors/api-error";

import { ChatWorkspace } from "./chat-workspace";

const conversationApi = vi.hoisted(() => ({
    createConversation: vi.fn(),
    getConversation: vi.fn(),
    listConversationMessages: vi.fn(),
    listConversations: vi.fn(),
    updateConversationTitle: vi.fn(),
}));
const chatApi = vi.hoisted(() => ({
    streamChat: vi.fn(),
}));
const router = vi.hoisted(() => ({
    push: vi.fn(),
    replace: vi.fn(),
}));

vi.mock("@/features/auth/auth-provider", () => ({
    useAuth: () => ({
        status: "authenticated",
        accessToken: "access-token",
        context: {
            role: "EMPLOYEE",
        },
        user: {
            userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            email: "employee@example.com",
            displayName: "Example Employee",
            role: "EMPLOYEE",
            permissions: ["chat:send", "chat:view_own"],
            organisation: {
                orgId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                name: "Example Organisation",
                plan: "FREE",
                retentionMode: "METADATA_ONLY",
            },
        },
        logout: vi.fn(),
    }),
}));

vi.mock("@/features/conversations/conversation.api", () => conversationApi);

vi.mock("./chat.api", () => chatApi);

vi.mock("next/navigation", () => ({
    useRouter: () => router,
}));

const firstConversation = {
    conversationId: "11111111-1111-4111-8111-111111111111",
    title: "Security review",
    messageCount: 2,
    createdAt: "2026-08-19T08:00:00.000Z",
    lastMessageAt: "2026-08-19T08:05:00.000Z",
};
const secondConversation = {
    conversationId: "22222222-2222-4222-8222-222222222222",
    title: "Provider analysis",
    messageCount: 1,
    createdAt: "2026-08-19T09:00:00.000Z",
    lastMessageAt: "2026-08-19T09:05:00.000Z",
};
const createdConversation = {
    conversationId: "77777777-7777-4777-8777-777777777777",
    title: "New conversation",
    messageCount: 0,
    createdAt: "2026-08-20T10:00:00.000Z",
};

function envelope(data: unknown, nextCursor: string | null = null) {
    return {
        success: true,
        data,
        meta: {
            requestId: "request-id",
            nextCursor,
        },
    };
}

describe("conversation workspace loading", () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        conversationApi.listConversations.mockResolvedValue(
            envelope({ items: [firstConversation, secondConversation] }),
        );
        conversationApi.getConversation.mockImplementation(
            async (_token: string, conversationId: string) => envelope(
                conversationId === firstConversation.conversationId
                    ? firstConversation
                    : secondConversation,
            ),
        );
        conversationApi.listConversationMessages.mockResolvedValue(
            envelope({
                items: [{
                    messageId: "33333333-3333-4333-8333-333333333333",
                    role: "assistant",
                    tokenCount: 24,
                    createdAt: "2026-08-19T08:05:00.000Z",
                    contentAvailable: false,
                }, {
                    messageId: "44444444-4444-4444-8444-444444444444",
                    role: "assistant",
                    createdAt: "2026-08-19T08:06:00.000Z",
                    contentAvailable: true,
                    content: "## Stored answer",
                }],
            }),
        );
        chatApi.streamChat.mockImplementation(async function* ({ signal }) {
            await new Promise<void>((resolve) => {
                if (signal.aborted) {
                    resolve();
                    return;
                }

                signal.addEventListener("abort", () => resolve(), { once: true });
            });
        });
    });

    it("loads real conversations and restores selected metadata-only history", async () => {
        const { rerender } = render(
            <ChatWorkspace
                key={firstConversation.conversationId}
                initialConversationId={firstConversation.conversationId}
            />,
        );

        expect(screen.getByText("Loading conversations…")).toBeInTheDocument();
        expect(screen.getByText("Loading conversation…")).toBeInTheDocument();

        expect(await screen.findByRole("heading", { name: "Security review" })).toBeInTheDocument();
        expect(screen.getByRole("note", { name: "Message retention" })).toHaveTextContent(
            "Prompt and response content are not stored.",
        );
        expect(screen.getByText(/1 previous message summary is retained/)).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Stored answer" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Provider analysis/ })).toHaveAttribute(
            "href",
            `/chat/${secondConversation.conversationId}`,
        );

        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "Streaming request" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));
        await waitFor(() => expect(chatApi.streamChat).toHaveBeenCalledTimes(1));
        const activeSignal = chatApi.streamChat.mock.calls[0]?.[0].signal;

        rerender(
            <ChatWorkspace
                key={secondConversation.conversationId}
                initialConversationId={secondConversation.conversationId}
            />,
        );

        expect(activeSignal?.aborted).toBe(true);

        await waitFor(() => {
            expect(conversationApi.getConversation).toHaveBeenLastCalledWith(
                "access-token",
                secondConversation.conversationId,
                expect.any(AbortSignal),
            );
        });
        expect(await screen.findByRole("heading", { name: "Provider analysis" })).toBeInTheDocument();
        expect(conversationApi.createConversation).not.toHaveBeenCalled();
    });

    it("loads bounded conversation and message pages without duplicate records", async () => {
        const unavailableMessage = {
            messageId: "33333333-3333-4333-8333-333333333333",
            role: "assistant",
            tokenCount: 24,
            createdAt: "2026-08-19T08:05:00.000Z",
            contentAvailable: false,
        };
        const storedMessage = {
            messageId: "44444444-4444-4444-8444-444444444444",
            role: "assistant",
            createdAt: "2026-08-19T08:06:00.000Z",
            contentAvailable: true,
            content: "## Stored answer",
        };
        conversationApi.listConversations
            .mockResolvedValueOnce(envelope({ items: [firstConversation] }, "conversation-cursor"))
            .mockResolvedValueOnce(envelope({ items: [firstConversation, secondConversation] }));
        conversationApi.listConversationMessages
            .mockResolvedValueOnce(envelope({ items: [unavailableMessage] }, "message-cursor"))
            .mockResolvedValueOnce(envelope({ items: [unavailableMessage, storedMessage] }));

        render(<ChatWorkspace initialConversationId={firstConversation.conversationId} />);

        await screen.findByRole("heading", { name: "Security review" });
        fireEvent.click(screen.getByRole("button", { name: "Load more conversations" }));

        expect(await screen.findByRole("link", { name: /Provider analysis/ })).toBeInTheDocument();
        expect(screen.getAllByRole("link", { name: /Security review/ })).toHaveLength(1);
        expect(conversationApi.listConversations).toHaveBeenLastCalledWith(
            "access-token",
            { cursor: "conversation-cursor" },
        );

        fireEvent.click(screen.getByRole("button", { name: "Load more history" }));

        expect(await screen.findByRole("heading", { name: "Stored answer" })).toBeInTheDocument();
        expect(screen.getByText(/1 previous message summary is retained/)).toBeInTheDocument();
        expect(conversationApi.listConversationMessages).toHaveBeenLastCalledWith(
            "access-token",
            firstConversation.conversationId,
            { cursor: "message-cursor" },
        );
    });

    it("renders masked policy and a successful terminal stream without exposing a raw provider payload", async () => {
        chatApi.streamChat.mockImplementationOnce(async function* () {
            yield {
                type: "policy",
                data: {
                    action: "ALLOW_WITH_MASK",
                    riskScore: 32,
                    categories: ["CONTACT_INFO"],
                    masked: true,
                },
            };
            yield {
                type: "routing",
                data: { provider: "groq", routingReason: "ordered", fallbackPosition: 0 },
            };
            yield { type: "token", data: { text: "Sanitized " } };
            yield { type: "token", data: { text: "answer" } };
            yield {
                type: "done",
                data: {
                    requestId: "55555555-5555-4555-8555-555555555555",
                    provider: "groq",
                    model: "openai/gpt-oss-20b",
                    routingReason: "ordered",
                    usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 },
                    latencyMs: 120,
                    cacheHit: false,
                    masked: true,
                },
            };
        });
        render(<ChatWorkspace initialConversationId={firstConversation.conversationId} />);

        await screen.findByRole("heading", { name: "Security review" });
        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "Contact alice@example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));

        expect(await screen.findByText("Sanitized answer")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Close open panel" })).not.toBeInTheDocument();
        expect(screen.getByText("ALLOW WITH MASK")).toBeInTheDocument();
        expect(screen.getByText("CONTACT INFO")).toBeInTheDocument();
        expect(screen.getByText("Applied")).toBeInTheDocument();
        expect(screen.getByText("7")).toBeInTheDocument();
        expect(chatApi.streamChat).toHaveBeenCalledWith(expect.objectContaining({
            prompt: "Contact alice@example.com",
        }));
    });

    it("finishes the first message before navigating to its new conversation", async () => {
        conversationApi.createConversation.mockResolvedValueOnce(envelope(createdConversation));
        let releaseStream: (() => void) | undefined;
        chatApi.streamChat.mockImplementationOnce(async function* () {
            yield { type: "token", data: { text: "First answer" } };
            await new Promise<void>((resolve) => {
                releaseStream = resolve;
            });
            yield {
                type: "done",
                data: {
                    requestId: "55555555-5555-4555-8555-555555555555",
                    provider: "groq",
                    model: "openai/gpt-oss-20b",
                    routingReason: "ordered",
                    usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
                    latencyMs: 120,
                    cacheHit: false,
                    masked: false,
                },
            };
        });
        render(<ChatWorkspace />);

        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "Keep this first message" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));

        expect(await screen.findByText("First answer")).toBeInTheDocument();
        expect(router.replace).not.toHaveBeenCalled();

        releaseStream?.();

        await waitFor(() => expect(router.replace).toHaveBeenCalledWith(
            `/chat/${createdConversation.conversationId}`,
        ));
        expect(chatApi.streamChat).toHaveBeenCalledWith(expect.objectContaining({
            conversationId: createdConversation.conversationId,
            prompt: "Keep this first message",
        }));
    });

    it("shows a safe BLOCK decision when the backend rejects before streaming", async () => {
        chatApi.streamChat.mockImplementationOnce(async function* () {
            throw new ApiError({
                status: 403,
                code: "POLICY_BLOCKED",
                message: "Policy blocked.",
                requestId: "66666666-6666-4666-8666-666666666666",
                details: { riskScore: 75, categories: ["CREDENTIAL", "UNSUPPORTED"] },
            });
        });
        render(<ChatWorkspace initialConversationId={firstConversation.conversationId} />);

        await screen.findByRole("heading", { name: "Security review" });
        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "blocked sentinel" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));

        expect(await screen.findByText("BLOCK")).toBeInTheDocument();
        expect(screen.getByText("CREDENTIAL")).toBeInTheDocument();
        expect(screen.queryByText("UNSUPPORTED")).not.toBeInTheDocument();
        expect(screen.getByText(
            "Your organisation policy blocked this request before provider execution.",
        )).toBeInTheDocument();
        expect(screen.queryByText("Policy blocked.")).not.toBeInTheDocument();
    });

    it("retries only a terminal failure with a fresh client request identity", async () => {
        let finishFirstAttempt: (() => void) | undefined;
        chatApi.streamChat
            .mockImplementationOnce(async function* () {
                yield { type: "token", data: { text: "Partial answer" } };
                await new Promise<void>((resolve) => {
                    finishFirstAttempt = resolve;
                });
                yield {
                    type: "error",
                    data: {
                        code: "PROVIDER_UNAVAILABLE",
                        message: "Provider unavailable.",
                        requestId: "77777777-7777-4777-8777-777777777777",
                        retryable: true,
                    },
                };
            })
            .mockImplementationOnce(async function* () {
                yield { type: "token", data: { text: "Recovered answer" } };
                yield {
                    type: "done",
                    data: {
                        requestId: "88888888-8888-4888-8888-888888888888",
                        provider: "groq",
                        model: "openai/gpt-oss-20b",
                        routingReason: "ordered",
                        latencyMs: 90,
                        cacheHit: false,
                        masked: false,
                    },
                };
            });
        render(<ChatWorkspace initialConversationId={firstConversation.conversationId} />);

        await screen.findByRole("heading", { name: "Security review" });
        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "Retry this prompt" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));

        expect(await screen.findByText("Partial answer")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Retry response" })).not.toBeInTheDocument();

        finishFirstAttempt?.();
        const retryButton = await screen.findByRole("button", { name: "Retry response" });
        const firstClientRequestId = chatApi.streamChat.mock.calls[0]?.[0].clientRequestId;
        fireEvent.click(retryButton);

        expect(await screen.findByText("Recovered answer")).toBeInTheDocument();
        await waitFor(() => expect(chatApi.streamChat).toHaveBeenCalledTimes(2));
        const secondClientRequestId = chatApi.streamChat.mock.calls[1]?.[0].clientRequestId;
        expect(firstClientRequestId).toMatch(/^[0-9a-f-]{36}$/u);
        expect(secondClientRequestId).toMatch(/^[0-9a-f-]{36}$/u);
        expect(secondClientRequestId).not.toBe(firstClientRequestId);
        expect(screen.getAllByText("Retry this prompt")).toHaveLength(1);
        expect(screen.queryByRole("button", { name: "Retry response" })).not.toBeInTheDocument();
    });

    it("offers retry after an aborted terminal attempt", async () => {
        chatApi.streamChat.mockImplementationOnce(async function* () {
            const abortError = new Error("aborted");
            abortError.name = "AbortError";
            throw abortError;
        });
        render(<ChatWorkspace initialConversationId={firstConversation.conversationId} />);

        await screen.findByRole("heading", { name: "Security review" });
        fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
            target: { value: "Abort-safe retry" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));

        expect(await screen.findByText("Response stopped")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Retry response" })).toBeEnabled();
        expect(screen.getByText(
            "The response was stopped before completion. You can retry safely.",
        )).toBeInTheDocument();
    });
});
