import { expect, test } from "vitest";
import {
  exportTimetableCsv,
  parseTimetableCsv,
  MAX_SOURCE_BYTES,
} from "./academic-import";
const target = {
  semester_id: "00000000-0000-4000-8000-000000000001",
  section_id: "00000000-0000-4000-8000-000000000002",
  version_id: "00000000-0000-4000-8000-000000000003",
  section_label: "A",
};
const header =
  "schema_version,subject,weekday,start_time,end_time,academic_section,attendance_units";
const parse = (text: string) =>
  parseTimetableCsv(new TextEncoder().encode(text), target);
test("CSV supports BOM, quoted commas/newlines, empty unknowns and separate attendance units", () => {
  const rows = parse(
    "\uFEFF" + header + '\n1,"Theory, first\ncontinued",1,08:00,10:00,A,2',
  );
  expect(rows[0]).toMatchObject({
    errors: [],
    data: {
      subject_label: "Theory, first\ncontinued",
      faculty: null,
      room: null,
      attendance_units: 2,
    },
  });
});
test("malformed CSV and missing/duplicate/unknown headers fail before staging", () => {
  for (const text of [
    "",
    header,
    "wrong,headers\n1,x",
    header + ",subject\n1,x,1,08:00,09:00,A,1,x",
    header + ",owner_id\n1,x,1,08:00,09:00,A,1,x",
    header + '\n1,"unclosed,1,08:00,09:00,A,1',
    "hello\0world",
  ])
    expect(() => parse(text)).toThrow();
  expect(() => parseTimetableCsv(new Uint8Array([0xff]), target)).toThrow();
  expect(() =>
    parseTimetableCsv(new Uint8Array(MAX_SOURCE_BYTES + 1), target),
  ).toThrow();
});
test("row validation exposes invalid scope, units, times, IDs and stale-format inputs", () => {
  const rows = parse(
    header +
      ",entry_id,revision,semester_id\n2,X,9,10:00,09:00,B,0,bad,0,other\n1,X,1,08:00,09:00,A,1,,2,",
  );
  expect(rows[0].errors).toEqual(
    expect.arrayContaining([
      "Unsupported CSV schema version",
      "Academic section does not match the selected target",
      "Invalid entry_id",
      "Invalid revision",
    ]),
  );
  expect(rows[0].errors.some((e) => e.includes("semester_id"))).toBe(true);
  expect(rows[1].errors).toContain("A revision requires entry_id");
});
test("duplicate semantic rows and repeated IDs are flagged, never silently combined", () => {
  const rows = parse(
    header + "\n1,X,1,08:00,09:00,A,1\n1,x,1,08:00:00,09:00:00,A,2",
  );
  expect(
    rows.every((r) =>
      r.errors.includes("Duplicate CSV row or repeated entry ID"),
    ),
  ).toBe(true);
});
test("column count errors, overlong text and row limits remain explicit", () => {
  expect(parse(header + "\n1,X,1,08:00,09:00,A,1,extra")[0].errors).toContain(
    "Column count differs from the header",
  );
  expect(
    parse(header + "\n1," + "x".repeat(501) + ",1,08:00,09:00,A,1")[0].errors,
  ).toContain("A text field exceeds 500 characters");
  expect(() =>
    parse(header + "\n" + Array(1001).fill("1,X,1,08:00,09:00,A,1").join("\n")),
  ).toThrow("1000");
});
test("formula-safe export round-trips literal apostrophes, quotes, newlines, unknowns and identity", () => {
  const entry = {
    id: "00000000-0000-4000-8000-000000000004",
    revision: 3,
    subject_label: '=HYPERLINK("x")\nnotes',
    subject_code: "'+literal",
    faculty: " @formula",
    room: null,
    weekday: 1,
    starts_at: "08:00:00",
    ends_at: "10:00:00",
    attendance_units: 2,
  };
  const csv = exportTimetableCsv([entry], target),
    rows = parse(csv);
  expect(csv).toContain("'=HYPERLINK");
  expect(csv).toContain("''+literal");
  expect(rows[0]).toMatchObject({
    errors: [],
    entry_id: entry.id,
    revision: 3,
    data: {
      subject_label: entry.subject_label,
      subject_code: entry.subject_code,
      faculty: entry.faculty.trim(),
      room: null,
      attendance_units: 2,
    },
  });
});
test("unknown text encodings and forged literal encoding are invalid", () => {
  expect(
    parse(header + ",text_encoding\n1,X,1,08:00,09:00,A,1,wrong")[0].errors,
  ).toContain("Unknown text encoding");
  expect(
    parse(header + ",text_encoding\n1,X,1,08:00,09:00,A,1,apostrophe-v1")[0]
      .errors,
  ).toContain("Encoded text must start with an apostrophe");
});
