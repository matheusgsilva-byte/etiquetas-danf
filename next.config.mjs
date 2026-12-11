const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:", // fotos de produtos vindas da UpSeller (marketplaces)
      "font-src 'self' data:",
      "connect-src 'self'",
      // Visualização do PDF: links assinados podem apontar para o S3/armazenamento externo.
      "frame-src 'self' https:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

/** @type {import("next").NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // A checagem de tipos roda separadamente (`npm run typecheck`); não bloqueia o deploy.
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  // O middleware faz uma cópia do corpo da requisição; acima deste limite o upload
  // chegaria truncado (PDFs de etiquetas com centenas de páginas passam de 20 MB).
  experimental: { middlewareClientMaxBodySize: "110mb" },
  serverExternalPackages: ["@prisma/client", "bcryptjs", "bullmq", "ioredis"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
