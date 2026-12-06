import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      "apps/**/*.test.{ts,tsx}",
      "packages/**/*.test.ts",
      "supabase/tests/**/*.test.ts",
    ],
    coverage: {
      include: [
        "apps/web/src/App.tsx",
        "apps/academic-api/src/app.ts",
        "apps/academic-api/src/backend.ts",
        "apps/academic-api/src/files.ts",
        "apps/academic-api/src/cleanup.ts",
        "apps/academic-api/src/extraction/{jobs,isolated,provider}.ts",
        "packages/**/src/**/*.ts",
      ],
      thresholds: { "packages/core/src/**": { lines: 100 } },
    },
  },
});
