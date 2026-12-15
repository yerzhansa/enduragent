import { z } from "zod";

export const AnswerCheckTextSchema = z.string().trim().min(1).max(2_000);
export function answerCheckResultSchema<T extends z.ZodType>(value: T) {
  const prose = {
    title: z.string().trim().min(1).max(160),
    body: z
      .string()
      .trim()
      .min(1)
      .max(2_000)
      .refine((body) => !body.includes("\n") && !body.includes("\r")),
  };
  return z.discriminatedUnion("outcome", [
    z.object({ ...prose, outcome: z.literal("understood"), value }).strict(),
    z.object({ ...prose, outcome: z.literal("ask"), value: z.null() }).strict(),
    z.object({ ...prose, outcome: z.literal("skip"), value: z.null() }).strict(),
  ]);
}
