import { emailCodeLimitChecks, handleEmailCodeRequest } from "@/lib/auth-email-code";
import { isLocalEnv } from "@/lib/auth-env";
import { allowedHostnames, authSiteUrl, codeRequestClient } from "@/lib/auth-request";
import { turnstileSecret, verifyTurnstile } from "@/lib/auth-turnstile";
import { logger, withRequestContext } from "@/lib/log";
import { readJsonBody } from "@/lib/push/server";
import {
  checkLimits,
  clientIp,
  defaultEmailCodePermission,
  defaultLimiterStore,
  limiterRequired,
} from "@/lib/rate-limit-server";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
let warnedNoIp = false;

/**
 * POST /auth/email-code `{ email, turnstileToken, locale? }`: asks Supabase Auth to e-mail a sign-in code,
 * after Turnstile, our limits and the one-time permission (lib/auth-email-code.ts). Same-origin JSON only.
 * The code is verified in the browser (`verifyOtp`, type "email"), which sets the session cookies.
 */
export const POST = withRequestContext("/auth/email-code", async (request: Request) => {
  const body = await readJsonBody(request);
  if (!body.ok)
    return Response.json(
      { ok: false, error: body.error },
      { status: body.status, headers: NO_STORE },
    );

  const ip = clientIp(request.headers);
  if (!ip && !warnedNoIp && !isLocalEnv()) {
    warnedNoIp = true;
    logger.warn("auth.email.ip_unknown", {
      reason: "no trusted client IP; all visitors count as one connection",
    });
  }
  const secret = turnstileSecret();
  const store = defaultLimiterStore();

  const outcome = await handleEmailCodeRequest(body.body, {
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
        ? ({ ip: from, email }) => checkLimits(store, emailCodeLimitChecks(from, email))
        : null,
      required: limiterRequired(),
    },
    permission: defaultEmailCodePermission(),
    ip,
    siteUrl: authSiteUrl(),
    sendOtp: ({ email, shouldCreateUser, locale, redirectTo }) =>
      codeRequestClient().auth.signInWithOtp({
        email,
        // `locale` seeds profiles.locale for brand-new users (handle_new_user trigger).
        options: { shouldCreateUser, data: { locale }, emailRedirectTo: redirectTo },
      }),
    log: (event, fields) =>
      event.endsWith("_error") ||
      event.endsWith("_unconfigured") ||
      event === "auth.email.send_failed"
        ? logger.error(event, fields)
        : logger.info(event, fields),
  });

  const headers: Record<string, string> = { ...NO_STORE };
  if (outcome.status === 429 && outcome.body.ok === false && outcome.body.retryAfter) {
    headers["Retry-After"] = String(outcome.body.retryAfter);
  }
  return Response.json(outcome.body, { status: outcome.status, headers });
});
