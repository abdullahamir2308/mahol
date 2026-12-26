import { z } from "zod";
import { uuidSchema } from "../ids";

/** The words of the chat filter (`moderation_terms`). The database checks length and small letters again. */
export const FILTER_WORD_MIN = 2;
export const FILTER_WORD_MAX = 64;

/** A word or a short phrase: trimmed, single spaces, small letters. */
export const filterWordSchema = z
  .string()
  .transform((text) => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(FILTER_WORD_MIN)
      .max(FILTER_WORD_MAX)
      // Something to match: a letter or a digit in any script, and no control or invisible characters.
      .regex(/[\p{L}\p{N}]/u)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  );

export const addFilterWordInputSchema = z.object({ word: filterWordSchema }).strict();
export const filterWordActiveInputSchema = z
  .object({ id: uuidSchema, isActive: z.boolean() })
  .strict();
export const removeFilterWordInputSchema = z.object({ id: uuidSchema }).strict();
