import process from "node:process";
import console from "node:console";
import { z } from "zod";
import { createBackend } from "./backend";
import { cleanupSources } from "./cleanup";
const env = z
  .object({
    SUPABASE_URL: z.url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  })
  .parse(process.env);
const result = await cleanupSources(
  createBackend(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
);
console.log(JSON.stringify(result));
if (result.failed) process.exitCode = 1;
