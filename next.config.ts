import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: { ignoreBuildErrors: true },
  // Dev only: let phones load the dev server through an ngrok tunnel (`npm run dev` starts one).
  // Without this, Next blocks its dev scripts on the tunnel host and pages never become interactive.
  allowedDevOrigins: ['*.ngrok-free.dev', '*.ngrok-free.app', '*.ngrok.app', '*.ngrok.io'],
  // Native image library for the Agent of the Month flyer and certificate (src/lib/award-art.ts), and pdfkit for the
  // business reports (src/lib/reports/pdf.ts, it reads its font data files from disk): load them from
  // node_modules at run time instead of bundling them.
  serverExternalPackages: ['@napi-rs/canvas', 'pdfkit'],
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
