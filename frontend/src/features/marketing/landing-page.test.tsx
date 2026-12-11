import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LoginPage from "@/app/(auth)/login/page";
import HomePage from "@/app/page";
import { LoginScreen } from "@/features/auth/login-screen";
import { LandingHeader } from "@/features/marketing/components/landing-header";

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe("public landing experience", () => {
    it("renders the core product story and workspace calls to action", () => {
        render(<HomePage />);

        expect(screen.getByRole("heading", { level: 1, name: "Protect sensitive data when you use AI" })).toBeInTheDocument();
        expect(screen.getByText(/checks your message before sending it to an AI provider/i)).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: /Enterprise AI needs a control plane/i })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Security controls before provider access" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "How ProxiAI works" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: /Security, reliability, and accounting/i })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Security claims backed by deterministic tests." })).toBeInTheDocument();
        expect(screen.getByText("VERIFIED RELEASE EVIDENCE")).toBeInTheDocument();
        expect(screen.getByText("78.24% lines")).toBeInTheDocument();
        expect(screen.getByText("77.62% lines")).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Try the admin dashboard with sample data." })).toBeInTheDocument();
        expect(screen.getAllByRole("link", { name: "Open Admin Demo" }).every((link) => link.getAttribute("href") === "/demo-admin")).toBe(true);
        expect(screen.getAllByRole("link", { name: /Log in/i }).every((link) => link.getAttribute("href") === "/login")).toBe(true);
    });

    it("keeps marketing navigation anchored to implemented sections", () => {
        render(<LandingHeader />);

        expect(screen.getAllByRole("link", { name: "Product" }).every((link) => link.getAttribute("href") === "#product")).toBe(true);
        expect(screen.getAllByRole("link", { name: "Architecture" }).every((link) => link.getAttribute("href") === "#architecture")).toBe(true);
        expect(screen.getAllByRole("link", { name: "Security" }).every((link) => link.getAttribute("href") === "#security")).toBe(true);
        expect(screen.getAllByRole("link", { name: "Evidence" }).every((link) => link.getAttribute("href") === "#evidence")).toBe(true);
        expect(screen.getAllByRole("link", { name: "Demo" }).every((link) => link.getAttribute("href") === "#demo")).toBe(true);
    });

    it("adds product previews and the actual AWS architecture to the live home", () => {
        render(<HomePage />);

        expect(screen.getByRole("heading", { name: "Explore the workspace" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "How the live demo runs on AWS" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Ask ProxiAI" })).toHaveAttribute("href", "#assistant");
    });

    it("asks for confirmation via submit and renders grounded answers with sources", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            answer: "ProxiAI masks sensitive data before routing.",
            refused: false,
            sources: [{ title: "Policy decisions", section: "masking" }],
        })));
        vi.stubGlobal("fetch", fetchMock);
        render(<HomePage />);

        const assistant = screen.getByRole("region", { name: "Ask ProxiAI" });
        const question = within(assistant).getByRole("textbox", { name: "Question" });
        const submit = within(assistant).getByRole("button", { name: "Ask question" });
        expect(submit).toBeDisabled();
        fireEvent.click(within(assistant).getByRole("button", { name: "How does ProxiAI mask sensitive data?" }));
        expect(question).toHaveValue("How does ProxiAI mask sensitive data?");
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(submit);

        expect(await within(assistant).findByText("ProxiAI masks sensitive data before routing.")).toBeInTheDocument();
        expect(within(assistant).getByText(/Policy decisions.*masking/)).toBeInTheDocument();
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/assistant/query", expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ question: "How does ProxiAI mask sensitive data?" }),
        }));
    });

    it("explains capacity limits without automatically sending another request", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 429 }));
        vi.stubGlobal("fetch", fetchMock);
        render(<HomePage />);

        const assistant = screen.getByRole("region", { name: "Ask ProxiAI" });
        fireEvent.change(within(assistant).getByRole("textbox", { name: "Question" }), { target: { value: "What is the request flow?" } });
        fireEvent.click(within(assistant).getByRole("button", { name: "Ask question" }));

        expect(await within(assistant).findByRole("alert")).toHaveTextContent("usage limit");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("shows a passwordless sample admin demo without exposing credentials", () => {
        render(<HomePage />);

        expect(screen.getByText(/No password needed/i)).toBeInTheDocument();
        expect(screen.getByText(/may take 1–2 minutes to wake/i)).toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/DEMO_PUBLIC_PASSWORD|ORG_ADMIN password/i);
        expect(document.body.textContent).not.toMatch(/admin-demo@novastack\.demo/i);
        expect(document.body.textContent).not.toMatch(/Trusted by|SOC 2 certified|Certified release evidence|Latest certified/i);
    });

    it("prefills only approved public identifiers and keeps a home path", async () => {
        const page = await LoginPage({
            searchParams: Promise.resolve({ demo: "public" }),
        });

        expect(page.type).toBe(LoginScreen);
        expect(page.props.initialValues).toEqual({
            email: "demo@novastack.demo",
            organisationSlug: "novastack",
        });

        const arbitraryQuery = await LoginPage({
            searchParams: Promise.resolve({ demo: ["public"] }),
        });
        expect(arbitraryQuery.props.initialValues).toBeUndefined();
    });
});
