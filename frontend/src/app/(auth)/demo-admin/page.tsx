import { PublicAdminDemoScreen } from "@/features/auth/public-admin-demo-screen";
import { AdminDemoScreen } from "@/features/admin/admin-demo-screen";

interface DemoAdminPageProps {
    readonly searchParams: Promise<{
        readonly expired?: string | string[];
        readonly mode?: string | string[];
    }>;
}

export default async function DemoAdminPage({
    searchParams,
}: DemoAdminPageProps) {
    const { expired, mode } = await searchParams;
    return mode === "live" || expired === "1"
        ? <PublicAdminDemoScreen expired={expired === "1"} />
        : <AdminDemoScreen />;
}
