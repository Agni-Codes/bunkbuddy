import { readFile } from "node:fs/promises";
import { createP3Database } from "./p3-database";
export async function createP4Database(seed = true) {
  const db = await createP3Database(seed);
  await db.exec(
    await readFile(
      new URL(
        "../migrations/202612060003_m4b_calendar_review.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return db;
}
