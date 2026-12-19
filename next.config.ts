import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Documents up to 15 MB each (several per upload) go through server actions.
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
};

export default nextConfig;
