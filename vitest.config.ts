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
      include: ["apps/web/src/App.tsx", "packages/**/src/**/*.ts"],
      thresholds: { "packages/core/src/**": { lines: 100 } },
    },
  },
});
