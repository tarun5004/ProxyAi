import { ArrowRight, Sparkle } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { ProxyFlowVisual } from "./proxy-flow-visual";

export function HeroSection() {
    return (
        <section className="mx-auto grid w-full max-w-295 items-center gap-8 px-5 pt-6 pb-10 sm:px-6 sm:pt-10 lg:grid-cols-[0.94fr_1.06fr] lg:gap-10 lg:px-8 lg:pt-14 lg:pb-14" id="product">
            <div className="min-w-0 motion-safe:animate-marketing-rise">
                <span className="inline-flex min-h-7 items-center rounded-full border border-brand/25 bg-surface px-3 text-[11px] font-semibold tracking-[0.02em] text-brand-dark">
                    POLICY-AWARE AI PROXY
                </span>
                <h1 className="mt-4 max-w-145 text-[clamp(2rem,4.25vw,3.75rem)] leading-[1.08] font-bold tracking-[-0.05em] text-text-primary sm:mt-6">
                    Protect sensitive data when you use AI
                </h1>
                <p className="mt-4 max-w-135 text-base leading-7 text-text-soft sm:mt-6 sm:text-lg sm:leading-8">
                    ProxiAI checks your message before sending it to an AI provider. Your organisation’s rules decide what to allow, mask, or block.
                </p>
                <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                    <Link
                        className="inline-flex min-h-12 items-center justify-center gap-4 rounded-lg bg-brand px-6 text-sm font-semibold text-white shadow-[0_10px_28px_rgb(11_143_56_/_18%)] transition-[background,transform] duration-200 hover:-translate-y-px hover:bg-brand-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand/25"
                        href="/demo-admin"
                    >
                        Open Admin Demo
                        <ArrowRight size={17} weight="bold" aria-hidden="true" />
                    </Link>
                    <a className="inline-flex min-h-12 items-center justify-center rounded-lg border border-border-default bg-surface px-6 text-sm font-semibold text-text-primary hover:border-brand/30 hover:text-brand-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand/25" href="#architecture">
                        Read architecture
                    </a>
                    <a className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-brand/25 bg-surface-green px-5 text-sm font-semibold text-brand-dark hover:border-brand/50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand/25" href="#assistant">
                        <Sparkle size={18} aria-hidden="true" />
                        Ask ProxiAI
                    </a>
                </div>
            </div>

            <ProxyFlowVisual />
        </section>
    );
}
