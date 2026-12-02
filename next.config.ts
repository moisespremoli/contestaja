import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Upload de minutas DOCX pelo painel admin.
  // proxyClientMaxBodySize: o proxy.ts guarda o corpo do pedido em memória e, acima do limite (10 MB por omissão),
  // corta-o em silêncio — os uploads de processos e da leitura automática podem chegar aos 25 MB.
  experimental: { serverActions: { bodySizeLimit: "15mb" }, proxyClientMaxBodySize: "30mb" },
  serverExternalPackages: ["docxtemplater", "pizzip", "@prisma/adapter-pg", "pg"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/(p|admin|api)/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
