import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { supabaseKeyError } from "./src/lib/supabase-key.ts";

export default defineConfig({
  plugins: [
    {
      name: "check-supabase-public-key",
      configResolved({ env }) {
        // Stop before Vite can embed a privileged value in a client asset.
        const error = supabaseKeyError(env.VITE_SUPABASE_ANON_KEY);
        if (error) throw new Error(error);
      },
    },
    react(),
    tailwindcss(),
  ],
});
