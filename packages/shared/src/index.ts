import { z } from "zod";
import { calculateAssessment, calculateMooc } from "@bunkbuddy/core";

const score = z.number().finite().nonnegative();
const component = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    maxMarks: score.positive(),
    weightPercent: score.max(100),
  })
  .strict();
const assessment = z
  .object({
    credits: score.optional(),
    provisional: z.boolean(),
    components: z.array(component).min(1).nullable(),
  })
  .strict();

export const academicConfigSchema = z
  .object({
    institutionId: z.string().min(1),
    provenance: z
      .object({
        source: z.string().min(1),
        officiallyVerified: z.literal(false),
        additionalPassRules: z.null(),
        roundingPolicy: z.string(),
      })
      .strict(),
    grading: z
      .object({
        rounding: z.enum(["none", "up", "nearest"]),
        scale: z
          .array(
            z
              .object({
                grade: z.string().min(1),
                minPercent: score.max(100),
                points: score.max(10),
              })
              .strict(),
          )
          .min(1),
      })
      .strict(),
    cgpaMode: z.enum(["credit_weighted", "mean_of_sgpa"]),
    assessments: z
      .object({
        theory: assessment,
        practical: assessment,
        segcv: assessment,
        mooc: z
          .object({
            credits: score,
            eseRawMaximum: score.positive().nullable(),
            policy: z
              .object({
                certificateWeight: score.max(1),
                eseWeight: score.max(1),
                allowCertificateOnly: z.boolean(),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict()
  .superRefine((config, context) => {
    try {
      for (const definition of [
        config.assessments.theory,
        config.assessments.practical,
        config.assessments.segcv,
      ]) {
        if (definition.components !== null)
          calculateAssessment(definition, {}, config.grading);
        else if (!definition.provisional)
          throw new RangeError("Unconfigured assessments must be provisional");
      }
      calculateMooc(
        null,
        { score: null, maxMarks: config.assessments.mooc.eseRawMaximum ?? 100 },
        config.grading,
        config.assessments.mooc.policy,
      );
    } catch (error) {
      context.addIssue({ code: "custom", message: (error as Error).message });
    }
  });

export type AcademicConfig = z.infer<typeof academicConfigSchema>;
const id = z.uuid();
const source = z.enum(["portal", "manual"]);
export const profileSchema = z.object({
  id,
  display_name: z.string().nullable(),
  institution_id: z.string().min(1),
});
export const semesterSchema = z.object({
  id,
  user_id: id,
  number: z.number().int().positive(),
  label: z.string().nullable(),
});
export const subjectSchema = z.object({
  id,
  user_id: id,
  semester_id: id,
  code: z.string().nullable(),
  name: z.string().min(1),
  credits: score.max(99.9),
  source,
});
export const attendanceSchema = z
  .object({
    subject_id: id,
    user_id: id,
    attended: z.number().int().nonnegative(),
    held: z.number().int().nonnegative(),
    remaining_planned: z.number().int().nonnegative().nullable(),
    source,
  })
  .refine((row) => row.attended <= row.held, "Attended cannot exceed held");
export const assessmentComponentSchema = z.object({
  id,
  user_id: id,
  subject_id: id,
  name: z.string().min(1),
  kind: z.enum(["internal", "external", "practical", "other"]),
  max_marks: score.positive(),
  weight_percent: score.max(100),
  sort: z.number().int(),
});
export const assessmentScoreSchema = z.object({
  component_id: id,
  user_id: id,
  score: score.nullable(),
  source,
});
export const gradeResultSchema = z.object({
  subject_id: id,
  user_id: id,
  grade: z.string().min(1),
  grade_points: score.max(10),
  credits: score.max(99.9),
});
export const targetSchema = z.object({
  id,
  user_id: id,
  semester_id: id,
  target_sgpa: score.max(10),
});

export const syncRunSchema = z.object({
  id,
  user_id: id,
  adapter_id: z.string().min(1),
  adapter_version: z.string().min(1),
  status: z.enum(["success", "failed"]),
  error_code: z.string().nullable(),
});
export const normalizedSnapshotSchema = z
  .object({
    semesters: z.array(semesterSchema),
    subjects: z.array(subjectSchema),
    attendance: z.array(attendanceSchema),
    components: z.array(assessmentComponentSchema),
    scores: z.array(assessmentScoreSchema),
    results: z.array(gradeResultSchema),
  })
  .strict();
export * from "./timetable";
export * from "./academic-import";
export * from "./calendar-review";
export * from "./calendar-extraction";

export * from "./calendar-reimport";
export * from "./calendar-matching";

export * from "./unified-calendar";
export * from "./marks";
