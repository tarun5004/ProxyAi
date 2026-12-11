import { ArchitectureSection } from "@/features/marketing/components/architecture-section";
import { DemoAccessSection } from "@/features/marketing/components/demo-access-section";
import { EnterpriseSection } from "@/features/marketing/components/enterprise-section";
import { FeatureSection } from "@/features/marketing/components/feature-section";
import { FinalCta } from "@/features/marketing/components/final-cta";
import { HeroSection } from "@/features/marketing/components/hero-section";
import { LandingFooter } from "@/features/marketing/components/landing-footer";
import { LandingHeader } from "@/features/marketing/components/landing-header";
import { ProblemSection } from "@/features/marketing/components/problem-section";
import { ProductDetails } from "@/features/marketing/components/product-details";
import { PublicAssistant } from "@/features/marketing/components/public-assistant";
import { ReleaseEvidence } from "@/features/marketing/components/release-evidence";
import { TrustStrip } from "@/features/marketing/components/trust-strip";
import { WorkflowSection } from "@/features/marketing/components/workflow-section";

export default function HomePage() {
    return (
        <div className="min-h-dvh overflow-x-hidden bg-app-bg">
            <LandingHeader />
            <main id="main-content">
                <HeroSection />
                <TrustStrip />
                <PublicAssistant />
                <ProblemSection />
                <FeatureSection />
                <WorkflowSection />
                <ArchitectureSection />
                <ProductDetails />
                <EnterpriseSection />
                <ReleaseEvidence />
                <DemoAccessSection />
                <FinalCta />
            </main>
            <LandingFooter />
        </div>
    );
}
