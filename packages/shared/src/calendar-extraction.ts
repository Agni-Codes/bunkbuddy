import { z } from "zod";
import { addCalendarDays } from "@bunkbuddy/core";
import {
  EXTRACTION_LIMITS,
  type EventDraft,
  type ExtractedCandidate,
  type ExtractionPage,
} from "./calendar-review";
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const monthPattern =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const pad = (n: number) => String(n).padStart(2, "0");
function explicitDate(y: number, m: number, d: number) {
  const s = String(y).padStart(4, "0") + "-" + pad(m) + "-" + pad(d);
  return y >= 1 && y <= 9999 && z.iso.date().safeParse(s).success ? s : null;
}
function dates(line: string) {
  const flags: string[] = [],
    found: { start: number; end: number; date: string | null }[] = [];
  function add(match: RegExpMatchArray, date: string | null) {
    if (
      !found.some(
        (f) => match.index! < f.end && match.index! + match[0].length > f.start,
      )
    )
      found.push({
        start: match.index!,
        end: match.index! + match[0].length,
        date,
      });
    if (!date && !flags.includes("invalid_date")) flags.push("invalid_date");
  }
  for (const m of line.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g))
    add(m, explicitDate(+m[1], +m[2], +m[3]));
  for (const m of line.matchAll(
    new RegExp(
      "\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(" +
        monthPattern +
        ")[\\s,-]+(\\d{4})\\b",
      "gi",
    ),
  ))
    add(
      m,
      explicitDate(
        +m[3],
        months.findIndex((x) => x.startsWith(m[2].toLowerCase().slice(0, 3))) +
          1,
        +m[1],
      ),
    );
  for (const m of line.matchAll(
    new RegExp(
      "\\b(" +
        monthPattern +
        ")\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})\\b",
      "gi",
    ),
  ))
    add(
      m,
      explicitDate(
        +m[3],
        months.findIndex((x) => x.startsWith(m[1].toLowerCase().slice(0, 3))) +
          1,
        +m[2],
      ),
    );
  for (const m of line.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    let date: string | null = null;
    if (+m[1] <= 12 && +m[2] <= 12 && +m[1] !== +m[2])
      flags.push("ambiguous_numeric_date");
    else
      date =
        +m[1] > 12
          ? explicitDate(+m[3], +m[2], +m[1])
          : explicitDate(+m[3], +m[1], +m[2]);
    add(m, date);
  }
  // A single shared month/year is explicit in this bounded range grammar.
  const short = line.match(
    new RegExp(
      "\\b(\\d{1,2})\\s*[-–]\\s*(\\d{1,2})\\s+(" +
        monthPattern +
        ")\\s+(\\d{4})\\b",
      "i",
    ),
  );
  if (short) {
    const month =
      months.findIndex((x) =>
        x.startsWith(short[3].toLowerCase().slice(0, 3)),
      ) + 1;
    const start = explicitDate(+short[4], month, +short[1]),
      end = explicitDate(+short[4], month, +short[2]);
    if (!start || !end) flags.push("invalid_date");
    if (start && end && end < start) flags.push("reversed_range");
    return { start, end: flags.includes("reversed_range") ? null : end, flags };
  }
  found.sort((a, b) => a.start - b.start);
  if (found.length > 2) flags.push("multiple_dates_require_review");
  if (!found.length)
    flags.push(
      new RegExp("\\b\\d{1,2}[\\s/-]+" + monthPattern + "\\b", "i").test(
        line,
      ) || /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2})?\b/.test(line)
        ? "missing_explicit_year"
        : "date_not_found",
    );
  const range = found.length >= 2;
  const start = found[0]?.date ?? null,
    end = range ? (found[1]?.date ?? null) : start;
  if (range && start && end && end < start) flags.push("reversed_range");
  return { start, end: flags.includes("reversed_range") ? null : end, flags };
}
export function classifyAcademicEvent(
  text: string,
  range: boolean,
): EventDraft["category"] {
  if (/\b(exam|examination|MSE|ESE|CIE|test)\b/i.test(text))
    return range || /\b(period|window)\b/i.test(text) ? "exam_period" : "exam";
  if (/\b(vacation|break)\b/i.test(text)) return "vacation";
  if (/\b(closure|closed|suspend(?:ed|sion))\b/i.test(text)) return "closure";
  if (/\bholiday\b/i.test(text)) return "holiday";
  if (/\bsemester\b/i.test(text)) {
    if (/\b(start|begin|commenc)/i.test(text)) return "semester_start";
    if (/\b(end|finish|conclu)/i.test(text)) return "semester_end";
    return "semester_period";
  }
  return "other";
}
export function candidatesFromPages(pages: readonly ExtractionPage[]) {
  const candidates: ExtractedCandidate[] = [],
    errors: string[] = [];
  for (const page of pages)
    for (const [i, text] of page.text.split(/\r?\n/).entries()) {
      const line = text.trim();
      if (!line) continue;
      if (
        !/\d{1,4}[-/.\s][\w\d]|holiday|vacation|closure|closed|semester|exam|MSE|ESE|academic|orientation|convocation|break/i.test(
          line,
        )
      )
        continue;
      const parsed = dates(line);
      if (
        parsed.flags.includes("date_not_found") &&
        !/\b(holiday|vacation|closure|closed|semester|exam|MSE|ESE|orientation|convocation|break)\b/i.test(
          line,
        )
      )
        continue;
      const flags = [...parsed.flags];
      if (page.confidence !== null && page.confidence < 0.8)
        flags.push("low_ocr_confidence");
      const explicitRange = !!(
        parsed.start &&
        parsed.end &&
        parsed.start !== parsed.end
      );
      const category = classifyAcademicEvent(line, explicitRange);
      let end = parsed.end;
      if (
        parsed.start &&
        end &&
        /\b(to|through|until)\b|[–]/i.test(line) &&
        !explicitRange &&
        !/\b\d{1,2}:\d{2}/.test(line)
      ) {
        end = null;
        flags.push("incomplete_range");
      }
      let times: [string | null, string | null] = [null, null];
      const timeMatch = line.match(
        /\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:-|–|to)\s*([01]?\d|2[0-3]):([0-5]\d)\b/,
      );
      if (timeMatch && !/\b(?:am|pm)\b/i.test(line))
        times = [
          pad(+timeMatch[1]) + ":" + timeMatch[2],
          pad(+timeMatch[3]) + ":" + timeMatch[4],
        ];
      else if (/\b\d{1,2}:\d{2}/.test(line)) flags.push("time_requires_review");
      if (times[0] && times[1] && times[1] <= times[0]) {
        times = [null, null];
        flags.push("time_requires_review");
      }
      const label = (key: string) =>
        line
          .match(new RegExp("\\b" + key + ":\\s*([^;|]+)", "i"))?.[1]
          .trim()
          .slice(0, 300) ?? null;
      let exclusive = end ? addCalendarDays(end, 1) : null;
      if (exclusive && !z.iso.date().safeParse(exclusive).success) {
        exclusive = null;
        flags.push("date_range_out_of_bounds");
      }
      const proposed: EventDraft = {
        title: line.slice(0, 300),
        description: line.slice(0, 4000),
        category,
        starts_on: parsed.start,
        ends_on_exclusive: exclusive,
        start_time: times[0],
        end_time: times[1],
        venue: label("(?:Venue|Room)"),
        subject_label: label("Subject"),
        exam_type:
          line.match(/\b(MSE|ESE|CIE-I|CIE-II|practical exam)\b/i)?.[0] ?? null,
      };
      candidates.push({
        proposed,
        page: page.page,
        line: i + 1,
        quote: line.slice(0, 2000).replace(/[\uD800-\uDBFF]$/, ""),
        confidence: page.confidence,
        method: page.method,
        uncertainty: [...new Set(flags)],
      });
      if (candidates.length === EXTRACTION_LIMITS.candidates) {
        errors.push("candidate_limit_reached");
        return { candidates, errors };
      }
    }
  const seen = new Map<string, ExtractedCandidate[]>();
  for (const c of candidates) {
    const d = c.proposed;
    if (!d.starts_on) continue;
    const key = JSON.stringify([
      d.title.toLowerCase().replace(/\s+/g, " "),
      d.category,
      d.starts_on,
      d.ends_on_exclusive,
    ]);
    seen.set(key, [...(seen.get(key) ?? []), c]);
  }
  for (const group of seen.values())
    if (group.length > 1)
      for (const c of group) c.uncertainty.push("possible_duplicate");
  return { candidates, errors };
}
