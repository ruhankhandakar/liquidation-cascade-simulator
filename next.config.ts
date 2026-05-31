import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "@kamino-finance/klend-sdk",
    "@kamino-finance/farms-sdk",
    "@kamino-finance/kliquidity-sdk",
    "@kamino-finance/scope-sdk",
    "@drift-labs/sdk",
    "@solana/web3.js",
    "@solana/kit",
    "@solana/spl-token",
  ],
};

export default nextConfig;
