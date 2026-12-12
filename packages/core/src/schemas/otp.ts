import { z } from "zod";
import { OTP_PATTERN } from "./plain";
import { phoneSchema } from "./phone";

// OTP_LENGTH and the pattern live in ./plain (no zod) for client code; re-exported to keep the API.
export { OTP_LENGTH } from "./plain";

/** The one-time code a user types: exactly six ASCII digits. */
export const otpSchema = z
  .string({ error: "invalid_code_format" })
  .regex(OTP_PATTERN, { error: "invalid_code_format" });

export const requestOtpSchema = z.object({ phone: phoneSchema });

export const verifyOtpSchema = z.object({ phone: phoneSchema, token: otpSchema });

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
