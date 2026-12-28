import { csvRoundTrip } from "./m7-csv.mjs";
import { checkOcr } from "./m7-ocr.mjs";
import { reviewPdf, preserveHoliday, reviseCalendar } from "./m7-calendar.mjs";
import { checkLimit } from "./m7-files.mjs";
import { Inconclusive } from "./safety.mjs";

export const comparisonName = "M7 compare, apply and repeat revised PDF";

export async function deleteCalendars(ctx, reviewed, revised) {
  await ctx.cleanupSource(revised.source.id, {
    action: "delete",
    expectedEvents: [revised.exam.id, revised.closure.id],
    both: true,
  });
  await ctx.cleanupSource(reviewed.source.id, {
    action: "delete",
    expectedEvents: [reviewed.holiday.id],
    both: true,
  });
  const remaining = await ctx.rest("academic_events", {
    query: {
      user_id: "eq." + ctx.users.A.id,
      semester_id: "eq." + ctx.scope.semester,
      select: "id",
    },
  });
  ctx.assert(
    remaining.ok && Array.isArray(remaining.data) && !remaining.data.length,
    "Calendar events remain after delete-events retirement.",
  );
}

export async function runM7(ctx) {
  // Isolation has already inspected these rows and the first CSV preview.
  // Retire the old comparison before checking exact calendar identities.
  await ctx.check("M7 CSV commit, export and re-import", () =>
    csvRoundTrip(ctx),
  );
  const ready = await ctx.check(
    "M7 retire M6 comparison and original",
    async () => {
      ctx.assert(
        ctx.m6CalendarSources?.length === 2,
        "M6 calendar controls missing.",
      );
      for (const id of ctx.m6CalendarSources) await ctx.cleanupSource(id);
    },
  );
  let reviewed, revised;
  const accepted =
    ready &&
    (await ctx.check(
      "M7 PDF evidence, acceptance, rejection and exam confirmation",
      async () => {
        reviewed = await reviewPdf(ctx);
      },
    ));
  await ctx.check("M7 OCR accuracy", () => checkOcr(ctx));
  const preserved =
    accepted &&
    (await ctx.check("M7 delete source and retain accepted events", () =>
      preserveHoliday(ctx, reviewed),
    ));
  const applied = await ctx.check(comparisonName, async () => {
    if (!ready) throw new Inconclusive("M6 source retirement failed.");
    if (!accepted) throw new Inconclusive("Initial PDF review failed.");
    if (!preserved)
      throw new Inconclusive(
        "Keep-events deletion or preservation check failed.",
      );
    revised = await reviseCalendar(ctx, reviewed);
  });
  if (applied)
    await ctx.check("M7 delete sources and their accepted events", () =>
      deleteCalendars(ctx, reviewed, revised),
    );
  await ctx.check("M7 oversized document rejected without storage", () =>
    checkLimit(ctx, true),
  );
  await ctx.check("M7 unsupported document rejected without storage", () =>
    checkLimit(ctx, false),
  );
}
