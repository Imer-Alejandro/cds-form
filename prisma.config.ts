import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";
import { getDatabaseUrl } from "./src/lib/database-url";

loadEnvConfig(process.cwd());

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "npx tsx prisma/seed.ts",
  },
  datasource: {
    url: getDatabaseUrl(),
  },
});
