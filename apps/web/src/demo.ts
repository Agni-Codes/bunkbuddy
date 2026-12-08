import { attendance, cgpa, marksDistribution, sgpa } from "@bunkbuddy/core";
import initial from "../../../packages/shared/institution.initial.json";

export const demoSubjects = [
  {
    name: "Engineering Physics",
    code: "PHY",
    attended: 27,
    held: 40,
    status: "At risk",
    tone: "coral",
  },
  {
    name: "Applied Mathematics",
    code: "MAT",
    attended: 30,
    held: 40,
    status: "Borderline",
    tone: "butter",
  },
  {
    name: "Programming Fundamentals",
    code: "CSE",
    attended: 36,
    held: 40,
    status: "Safe",
    tone: "mint",
  },
  {
    name: "Communication Skills",
    code: "ENG",
    attended: 28,
    held: 32,
    status: "Safe",
    tone: "sky",
  },
].map((subject) => ({
  ...subject,
  ...attendance({
    attended: subject.attended,
    held: subject.held,
    required: 0.75,
  }),
}));

export const demoOverall = attendance({
  attended: 121,
  held: 152,
  required: 0.75,
});
export const demoGpa = sgpa([
  { credits: 4, points: 9 },
  { credits: 3, points: 8 },
  { credits: 3, points: 8 },
]);
// Explicit fixtures for the preview; never presented as account or portal records.
export const demoSemesters = [
  {
    label: "Semester 1",
    results: [
      { credits: 4, points: 7 },
      { credits: 6, points: 8 },
    ],
  },
  {
    label: "Semester 2",
    results: [
      { credits: 4, points: 8 },
      { credits: 6, points: 8 },
    ],
  },
  {
    label: "Semester 3",
    results: [
      { credits: 4, points: 9 },
      { credits: 6, points: 8 },
    ],
  },
  {
    label: "Current",
    results: [
      { credits: 4, points: 9 },
      { credits: 6, points: 8 },
    ],
  },
].map((semester) => ({ ...semester, value: sgpa(semester.results)! }));
export const demoCgpa = cgpa(demoSemesters.map((semester) => semester.results));
export const demoComponents = initial.assessments.theory.components.map(
  (component, index) => ({
    ...component,
    score: [64, 64, 32, null][index],
  }),
);
export const demoMarks = marksDistribution(demoComponents);
export const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
