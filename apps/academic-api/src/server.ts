import process from "node:process";
import { z } from "zod";
import { createBackend } from "./backend";
import { createAcademicApi } from "./app";
const config = z
  .object({
    SUPABASE_URL: z.url().refine((value) => {
      const url = new URL(value);
      return (
        !url.username &&
        !url.password &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
      );
    }, "Use HTTPS except for a localhost development service"),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    ACADEMIC_ALLOWED_ORIGINS: z.string().min(1),
    ACADEMIC_API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  })
  .parse(process.env);
const origins = config.ACADEMIC_ALLOWED_ORIGINS.split(",").map(
  (x) => new URL(x.trim()).origin,
);
const app = await createAcademicApi(
  createBackend(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY),
  origins,
);
await app.listen({ port: config.ACADEMIC_API_PORT, host: "0.0.0.0" });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
