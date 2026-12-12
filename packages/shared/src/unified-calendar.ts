import { z } from "zod";
import { calendarDay } from "@bunkbuddy/core";
import { academicEventSchema, eventEvidenceSchema } from "./calendar-review";
export const calendarRangeSchema = z
  .object({
    start: z.iso.date(),
    end: z.iso.date(),
  })
  .strict()
  .refine(({ start, end }) => {
    try {
      const days = (calendarDay(end) - calendarDay(start)) / 86400000;
      return days > 0 && days <= 42;
    } catch {
      return false;
    }
  }, "Request 1–42 days, with an exclusive end date");
export const calendarResponseSchema = z.object({
  events: z.array(academicEventSchema),
  evidence: z.array(eventEvidenceSchema),
});
