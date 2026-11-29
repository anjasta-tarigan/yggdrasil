import { withWorkflow } from "workflow/next";
import type { NextConfig } from "next";

// When YGGDRASIL_ELECTRON=1, Next.js emits `output: "standalone"`: a
// self-contained server (.next/standalone/server.js + node_modules) that
// Electron's main process spawns as the local app server. Off by default so
// the web/CI build is unchanged.
const isElectronBuild = process.env.YGGDRASIL_ELECTRON === "1";

const nextConfig: NextConfig = {
  ...(isElectronBuild ? { output: "standalone" } : {}),
  // Disable source maps in production to reduce 300-500MB of build memory.
  // Source maps add no runtime value in production; enable via env var if needed.
  productionBrowserSourceMaps: false,
  // Keep the Git checkout (which can carry an actions/checkout auth header) and
  // the local data dir out of the standalone server bundle electron-builder
  // ships. scripts/electron-build.mjs also removes them after the build as a
  // second line of defence.
  outputFileTracingExcludes: {
    // Keep the Git checkout (which can carry an actions/checkout auth header)
    // and the local data dir out of the standalone server bundle electron-builder
    // ships. scripts/electron-build.mjs also removes them after the build as a
    // second line of defence.
    '*': ['**/.git/**', '**/data/**'],
  },
  typescript: {
    // Disable TypeScript type checking during builds to prevent OOM crashes
    // on resource-constrained systems. Type checking is still done via
    // `tsc --noEmit` in development and CI.
    ignoreBuildErrors: true,
  },
  serverExternalPackages: [
    "sqlite-vec",
    "onnxruntime-node",
    // Node.js-only document extraction libs — not for browser bundling.
    "pdf-parse",
    "mammoth",
    "xlsx",
    "adm-zip",
    // Native modules that can't be bundled by Turbopack (.node files).
    "@mongodb-js/zstd",
    // MCP SDK with package exports that don't match Turbopack conditions.
    "@modelcontextprotocol/sdk",
    // PostHog SDK with native module dependencies.
    "posthog-node",
    // pkce-challenge has package exports that don't match Turbopack conditions.
    "pkce-challenge",
    // AI SDK packages depend on Node.js modules — externalize all of them.
    "@ai-sdk/*",
    // Dev-only packages — exclude from the production bundle.
    "vitest",
    "@testing-library/*",
    "drizzle-kit",
  ],
  experimental: {
    cpus: 1,
    turbopackMemoryEviction: "full",
    optimizePackageImports: [
      "@phosphor-icons/react",
      "@xyflow/react",
      "shiki",
      "three",
      "@react-three/fiber",
      "@react-three/drei",
      "mermaid",
      "katex",
    ],
  },
};

export default withWorkflow(nextConfig);
