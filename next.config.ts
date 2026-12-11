import type { NextConfig } from "next";

const backend = (process.env.FASTAPI_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const nextConfig: NextConfig = {
  experimental: { proxyTimeout: 360_000 },
  async redirects() {
    return [{ source: "/auth/login", destination: "/dashboard", permanent: false }];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: process.env.VERCEL === "1" ? "/api/" : backend + "/api/:path*",
      },
    ];
  },
};

export default nextConfig;
