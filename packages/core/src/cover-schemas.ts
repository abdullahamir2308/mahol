import { z } from "zod";
import { COVER_COLOR_RE, COVER_FORMATS, COVER_KEY_RE, COVER_PRESET_RE } from "./covers";
import { uuidSchema } from "./ids";

/**
 * Zod schemas for the cover server actions. They live apart from the pure cover rules in `./covers` so the
 * browser bundle of the create form (which needs the constants and helpers, not zod) stays about 30 KB gzipped
 * smaller: a module with top-level zod calls is kept whole as soon as one of its exports is used.
 */

export const coverPresetSchema = z.string().regex(COVER_PRESET_RE);
export const coverColorSchema = z.string().regex(COVER_COLOR_RE);
export const coverKeySchema = z.string().regex(COVER_KEY_RE);
export const coverFormatSchema = z.enum(COVER_FORMATS);

/** What the host chose, as the browser sends it to the server action. */
export const coverChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("auto") }),
  z.object({ kind: z.literal("preset"), id: coverPresetSchema }),
  z.object({
    kind: z.literal("upload"),
    key: coverKeySchema,
    color: coverColorSchema,
    format: coverFormatSchema.default("webp"),
  }),
]);
export type CoverChoice = z.input<typeof coverChoiceSchema>;

export const createCoverUploadSchema = z.object({
  planId: z
    .string()
    .transform((v) => v.toLowerCase())
    .pipe(uuidSchema),
  format: coverFormatSchema.default("webp"),
});

export const setPlanCoverSchema = z.object({
  planId: z
    .string()
    .transform((v) => v.toLowerCase())
    .pipe(uuidSchema),
  cover: coverChoiceSchema,
});
export type SetPlanCoverInput = z.infer<typeof setPlanCoverSchema>;
