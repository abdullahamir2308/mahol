import { z } from "zod";
import { phoneSchema } from "./phone";

/** Length of the SMS code (Supabase Auth default, also used by Twilio Verify). */
export const OTP_LENGTH = 6;

/** The one-time code a user types: exactly six ASCII digits. */
export const otpSchema = z
  .string({ error: "invalid_code_format" })
  .regex(/^\d{6}$/, { error: "invalid_code_format" });

export const requestOtpSchema = z.object({ phone: phoneSchema });

export const verifyOtpSchema = z.object({ phone: phoneSchema, token: otpSchema });

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
