import { attendance, marksDistribution, sgpa } from "@bunkbuddy/core";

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
export const demoMarks = marksDistribution([
  { maxMarks: 80, weightPercent: 16, score: 64 },
  { maxMarks: 80, weightPercent: 16, score: 64 },
  { maxMarks: 40, weightPercent: 8, score: 32 },
  { maxMarks: 60, weightPercent: 60, score: null },
]);
export const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
