import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  // pdfkit must load NATIVELY from node_modules, never be bundled into the
  // server chunks: pdfkit 0.20 resolves its standard-font metrics through
  // Node package imports ("#standard-fonts/Helvetica" → its own
  // package.json "imports" field), which only resolve when the module runs
  // from its real package location. Bundled into a webpack chunk the
  // specifier has no package.json context and every PDF generation fails
  // with "Cannot find module '#standard-fonts/Helvetica'" in production
  // (dev worked only because the build machine's node_modules was
  // reachable). Keeping it external also makes output file tracing ship the
  // complete package (including js/standard-fonts/*.cjs) in the standalone
  // deployment. sharp is native and must never be bundled either.
  serverExternalPackages: ["pdfkit", "sharp"],
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Allow the preview URL origin so Next.js doesn't treat HMR client
  // connections and same-origin API requests as cross-origin. Without
  // this, Chrome on the HTTPS preview URL sometimes refuses to send
  // the session cookie on API requests because it sees them as cross-
  // origin (preview-chat-*.space-z.ai vs localhost:3000).
  allowedDevOrigins: [
    "*.space-z.ai",
    "preview-chat-*.space-z.ai",
    "localhost",
    "localhost:3000",
    "127.0.0.1",
    "127.0.0.1:3000",
  ],
};

export default nextConfig;
