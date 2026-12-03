import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // pdf-parse runs pdf.js, which loads its worker from a separate file at
  // runtime. Bundling pdf-parse breaks that path ("Setting up fake worker
  // failed: Cannot find module ...pdf.worker.mjs"), so load it from
  // node_modules as-is instead. Same fix as DocuMind.
  serverExternalPackages: ["pdf-parse"],
  turbopack: {
    // Both the repo root and web/ have a package-lock.json, so Next warns on
    // every start that it had to guess. Name the repo root explicitly (it's
    // what Next picks anyway). Setting web/ here instead makes Turbopack write
    // its loader output to web/web/.next, a doubled path.
    root: path.join(__dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Profile pictures from the sign-in providers. Object form, not new URL():
    // a URL pattern also pins the query string to "", which rejects GitHub's
    // avatar URLs (they end in ?v=4). Leaving `search` out allows any query.
    remotePatterns: [
      { protocol: "https", hostname: "avatars.githubusercontent.com", pathname: "/**" },
      { protocol: "https", hostname: "lh3.googleusercontent.com", pathname: "/**" },
    ],
  },
};

export default nextConfig;
