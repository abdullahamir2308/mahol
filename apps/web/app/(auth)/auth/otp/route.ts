import { handleOtpRequest, otpLimitChecks } from "@/lib/auth-otp";
import { SIGNUP_GATE_DISTINCT_ID } from "@/lib/auth-paths";
import { isLocalEnv } from "@/lib/auth-env";
import { allowedHostnames, codeRequestClient } from "@/lib/auth-request";
import { SMOKE_HEADER, smokeBypassAllowed } from "@/lib/auth-smoke";
import { turnstileSecret, verifyTurnstile } from "@/lib/auth-turnstile";
import { isFeatureEnabled } from "@/lib/flags";
import { logger, withRequestContext } from "@/lib/log";
import { loadPhoneCountries } from "@/lib/phone-countries";
import { readJsonBody } from "@/lib/push/server";
import {
  checkLimits,
  clientIp,
  defaultLimiterStore,
  defaultSendAllowance,
  defaultSignupBlockCheck,
  limiterRequired,
} from "@/lib/rate-limit-server";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
let warnedNoLimiter = false;
let warnedNoIp = false;

/**
 * POST /auth/otp `{ phone, turnstileToken, locale? }`: asks Supabase Auth to text a sign-in code,
 * after Cloudflare Turnstile, the per-IP / per-phone limits, the ban list and the one-time send allowance
 * (lib/auth-otp.ts). Same-origin JSON only. The code is verified in the browser as before (`verifyOtp`), which sets the session cookies.
 */
export const POST = withRequestContext("/auth/otp", async (request: Request) => {
  const body = await readJsonBody(request);
  if (!body.ok)
    return Response.json(
      { ok: false, error: body.error },
      { status: body.status, headers: NO_STORE },
    );

  const ip = clientIp(request.headers);
  if (!ip && !warnedNoIp && !isLocalEnv()) {
    // Off Vercel the forwarding headers aren't trusted: only the per-phone limits apply then.
    warnedNoIp = true;
    logger.warn("auth.otp.ip_unknown", { reason: "no trusted client IP; per-IP limit skipped" });
  }
  const secret = turnstileSecret();
  const store = defaultLimiterStore();
  if (!store && !warnedNoLimiter) {
    warnedNoLimiter = true;
    logger.warn("auth.otp.limiter_skipped", { reason: "no service-role key configured" });
  }
  const client = codeRequestClient();

  const outcome = await handleOtpRequest(body.body, {
    countries: () => loadPhoneCountries(client),
    verifyCaptcha: secret.secret
      ? (token) =>
          verifyTurnstile(token, {
            secret: secret.secret as string,
            test: secret.test,
            remoteIp: ip,
            hostnames: allowedHostnames(request),
          })
      : null,
    limits: {
      check: store
        ? ({ ip: from, phone, smoke }) => checkLimits(store, otpLimitChecks(from, phone, smoke))
        : null,
      required: limiterRequired(),
    },
    isBlocked: defaultSignupBlockCheck(),
    allowSend: defaultSendAllowance(),
    ip,
    // Staging smoke runs only (APP_ENV=staging + secret header); production ignores the header.
    captchaBypassed: smokeBypassAllowed(request.headers.get(SMOKE_HEADER)),
    allowSignup: () =>
      isFeatureEnabled("public_signup", SIGNUP_GATE_DISTINCT_ID, { sendEvents: false }),
    sendOtp: ({ phone, shouldCreateUser, locale }) =>
      client.auth.signInWithOtp({
        phone,
        // `locale` seeds profiles.locale for brand-new users (handle_new_user trigger).
        options: { channel: "sms", shouldCreateUser, data: { locale } },
      }),
    log: (event, fields) =>
      event === "auth.otp.limiter_error" ||
      event === "auth.otp.block_check_error" ||
      event === "auth.otp.allowance_refused" ||
      event.endsWith("_unconfigured")
        ? logger.error(event, fields)
        : logger.info(event, fields),
  });

  const headers: Record<string, string> = { ...NO_STORE };
  if (outcome.status === 429 && outcome.body.ok === false && outcome.body.retryAfter) {
    headers["Retry-After"] = String(outcome.body.retryAfter);
  }
  return Response.json(outcome.body, { status: outcome.status, headers });
});
