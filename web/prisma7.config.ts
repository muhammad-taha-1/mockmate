// Prisma 7 reads its settings (including the database URL) from this file
// rather than from schema.prisma. Next.js keeps secrets in .env.local, so load
// that explicitly — plain `dotenv/config` would only look at .env.
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

config({ path: ".env.local", quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
