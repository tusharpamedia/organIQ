import type { NextConfig } from "next";
const backend = process.env.DJANGO_INTERNAL_URL || "http://127.0.0.1:8000";
const config: NextConfig = {
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/admin/:path*", destination: backend + "/admin/:path*/" },
      { source: "/api/:path*", destination: backend + "/api/:path*/" },
      { source: "/static/:path*", destination: backend + "/static/:path*" },
    ];
  },
};
export default config;
