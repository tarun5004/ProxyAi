import type { NextConfig } from "next";

type FrontendBuildEnvironment = Partial<Pick<
    NodeJS.ProcessEnv,
    "BACKEND_INTERNAL_ORIGIN" | "FRONTEND_ASSET_ORIGIN" | "NODE_ENV" | "VERCEL"
>>;

export function createNextConfig(
    environment: FrontendBuildEnvironment,
): NextConfig {
    const isVercelBuild = environment.VERCEL === "1";

    if (isVercelBuild) {
        return {
            poweredByHeader: false,
            reactStrictMode: true,
        };
    }

    const assetPrefix = environment.NODE_ENV === "production"
        ? environment.FRONTEND_ASSET_ORIGIN || undefined
        : undefined;

    if (assetPrefix) {
        const url = new URL(assetPrefix);
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || assetPrefix.endsWith("/")) {
            throw new Error("FRONTEND_ASSET_ORIGIN must be an HTTPS URL without a trailing slash, credentials, query or fragment.");
        }
    }

    return {
        output: "standalone",
        assetPrefix,
        poweredByHeader: false,
        reactStrictMode: true,
        async rewrites() {
            const backendOrigin = environment.BACKEND_INTERNAL_ORIGIN
                ?? (environment.NODE_ENV === "production"
                    ? undefined
                    : "http://localhost:8080");

            if (!backendOrigin) {
                return [];
            }

            const parsedOrigin = new URL(backendOrigin);

            if (parsedOrigin.origin !== backendOrigin) {
                throw new Error(
                    "BACKEND_INTERNAL_ORIGIN must be an exact URL origin.",
                );
            }

            return [
                {
                    source: "/api/:path*",
                    destination: `${backendOrigin}/api/:path*`,
                },
                {
                    source: "/health/:path*",
                    destination: `${backendOrigin}/health/:path*`,
                },
            ];
        },
    };
}

const nextConfig = createNextConfig(process.env);

export default nextConfig;
