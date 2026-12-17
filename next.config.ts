import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Design choices we send the client open on this site's own address.
  async rewrites() {
    return [{ source: "/designs/:path*", destination: "https://elysiumbuilds.dev/designs/:path*" }];
  },
  experimental: {
    // Agreement files (up to 3 MB) are uploaded through a server action.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async redirects() {
    // Leads were renamed to Tickets — keep old links working.
    return [
      { source: "/leads", destination: "/tickets", permanent: true },
      { source: "/leads/:id", destination: "/tickets/:id", permanent: true },
    ];
  },
};

export default nextConfig;
