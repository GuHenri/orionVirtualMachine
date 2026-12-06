import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `npm run dev` usa .next-dev para não colidir com `next build` (.next) quando rodam ao mesmo tempo.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@juridico-ia/contracts", "@juridico-ia/design-system"],
  poweredByHeader: false,
};

export default nextConfig;
