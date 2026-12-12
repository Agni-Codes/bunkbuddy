import { readFile } from "node:fs/promises";
import { createP4Database } from "./p4-database";
export async function createP5Database(seed = true) {
  const db = await createP4Database(seed);
  await db.exec(
    await readFile(
      new URL(
        "../migrations/202612070001_m4b_calendar_reimport.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return db;
}
