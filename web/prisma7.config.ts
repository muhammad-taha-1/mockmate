// Prisma 7 reads its settings (including the database URL) from this file
// rather than from schema.prisma. Load .env.local first, then .env, the same
// files Next.js reads (dotenv never overwrites a variable that's already set).
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

config({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
