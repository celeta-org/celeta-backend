import { z } from 'zod';

/** Respostas esperadas do provedor de IA. Tudo é validado antes de usar. */

export const criteriaSuggestionSchema = z.object({
  requirements: z
    .object({
      skills: z.array(z.string().max(120)).max(30).default([]),
      requirements: z.array(z.string().max(300)).max(30).default([]),
    })
    // prefault: o {} passa pelo schema e recebe os defaults internos (Zod 4).
    .prefault({}),
  criteria: z
    .array(
      z.object({
        name: z.string().min(1).max(150),
        details: z.string().max(1000).nullable().optional(),
        criterionType: z.enum(['REQUIRED', 'DESIRABLE']),
        weight: z.coerce.number().gt(0).lte(10).default(1),
      }),
    )
    .min(1)
    .max(20),
});

export const searchInterpretationSchema = z.object({
  keywords: z.array(z.string().max(60)).max(15).default([]),
  filters: z
    .object({
      seniority: z.enum(['INTERN', 'JUNIOR', 'MID', 'SENIOR', 'LEAD']).nullable().optional(),
      workMode: z.enum(['ONSITE', 'HYBRID', 'REMOTE']).nullable().optional(),
      location: z.string().max(120).nullable().optional(),
      professionalArea: z.string().max(120).nullable().optional(),
    })
    .prefault({}),
});

export const screeningResultSchema = z.object({
  summary: z.string().max(4000).nullable().optional(),
  evaluations: z
    .array(
      z.object({
        criterionId: z.string(),
        result: z.enum(['MET', 'NOT_MET', 'INSUFFICIENT_EVIDENCE']),
        evidence: z.string().max(4000).nullable().optional(),
        rationale: z.string().max(4000).nullable().optional(),
        confidence: z.number().min(0).max(1).nullable().optional(),
        uncertaintyNote: z.string().max(1000).nullable().optional(),
      }),
    )
    .max(50),
});
