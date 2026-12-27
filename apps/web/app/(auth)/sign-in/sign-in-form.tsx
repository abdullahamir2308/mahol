"use client";

import {
  dialCode,
  EMAIL_OTP_LENGTH,
  formatPhone,
  isOtpCode,
  isValidNationalNumber,
  nationalToE164,
  OTP_LENGTH,
  type PhoneCountry,
} from "@mahol/core";
import { Button, Input, OtpInput, PhoneInput, type PhoneInputCountry } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { LegalLinks } from "../../(legal)/_components/legal-links";
import { CONTACT_MARKER, ContactText } from "../account-status/_components/contact-address";
import type { ContactInfo } from "../account-status/_lib/contact";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authErrorCode, formatCountdown, resendSecondsLeft } from "../../../lib/auth-errors";
import { identify, track } from "../../../lib/analytics";
import { continuePath } from "../../../lib/auth-paths";
import { phoneCountryText, type AuthTextSource } from "../../../lib/phone-country-text";
import type { SignInMethods } from "../../../lib/auth-sign-in-methods";
import { GoogleButton } from "./google-button";
import { InAppNote } from "./in-app-note";
import {
  postEmailCodeRequest,
  postOtpRequest,
  type OtpRequestResult,
  type SignInErrorCode,
} from "./otp-request";
import { useTurnstile } from "./turnstile";
// Type only: the module itself is loaded on demand (see loadBrowserClient).
import type { createSupabaseBrowserClient } from "../../../lib/supabase/client";

/**
 * main: Google and the e-mail form. phone: the phone form (on its own page where the others exist).
 * otp: the code that was sent. closed: "you're not on the invite list". unavailable: no way is on right now.
 */
type Step = "main" | "phone" | "otp" | "closed" | "unavailable";
/** Where the code went. */
type Target = { kind: "phone" | "email"; value: string };

/** Shape only, without the zod schema the server uses (this page has a size budget). */
const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

/**
 * The Supabase browser client (auth, realtime, storage: about 55 KB gzipped) is not needed to paint
 * this page, so it is loaded after the page is interactive and shared by every call. A failed load
 * (offline) is retried on the next call, and surfaces as a normal network error to the caller.
 */
type BrowserClient = ReturnType<typeof createSupabaseBrowserClient>;
let browserClient: Promise<BrowserClient> | undefined;
function loadBrowserClient(): Promise<BrowserClient> {
  browserClient ??= import("../../../lib/supabase/client").then(
    (module) => module.createSupabaseBrowserClient(),
    (error: unknown) => {
      browserClient = undefined;
      throw error;
    },
  );
  return browserClient;
}

const ltr = (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>;

function offline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * S2: Google, or a code by e-mail (eight digits) or phone (six) -> /auth/continue?next=... (onboarding or the destination).
 * The code and Google's proof go from the browser straight to Supabase Auth, so limits per connection apply per
 * visitor, and the session is stored in cookies (@supabase/ssr) for the server to read.
 */
export function SignInForm({
  next,
  locale,
  countries,
  methods,
  inAppBrowser,
  abroad,
  contact,
  turnstile,
}: {
  next: string;
  locale: string;
  /** Enabled sign-in countries (database config), in display order. At least one. */
  countries: readonly PhoneCountry[];
  /** What this deployment offers (lib/auth-sign-in-methods.ts). */
  methods: SignInMethods;
  /** The page was opened inside another app: Google doesn't work there. */
  inAppBrowser: boolean;
  /** The visitor seems to be outside Pakistan: a note, nothing else. */
  abroad: boolean;
  /** Where to write for help (the blocked-number message); a marked placeholder until it is known. */
  contact: ContactInfo;
  /** Cloudflare Turnstile site key and its strings (catalog namespace `safety.turnstile`). */
  turnstile: { siteKey: string | null; label: string; failed: string };
}) {
  const t = useTranslations("auth");
  const brand = useTranslations("brand")("name");
  // Country strings are looked up by keys that come from the database.
  const countryText = (c: PhoneCountry) => phoneCountryText(t as unknown as AuthTextSource, c);

  const googleClientId = inAppBrowser && methods.email ? null : methods.googleClientId;
  const hasMain = methods.email || googleClientId !== null;
  const [step, setStep] = useState<Step>(
    hasMain ? "main" : methods.phone ? "phone" : "unavailable",
  );
  const [iso, setIso] = useState(countries[0]?.isoCode ?? "");
  const [national, setNational] = useState("");
  const [email, setEmail] = useState("");
  const [target, setTarget] = useState<Target>({ kind: "phone", value: "" });
  const [googleAttempt, setGoogleAttempt] = useState(0);
  const [code, setCode] = useState("");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPending] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  /** A new code is being asked for: the old one is about to end, so the field waits. */
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<SignInErrorCode | null>(null);
  /** The error came from Google's side: shown under its button, not at the e-mail field. */
  const [fromGoogle, setFromGoogle] = useState(false);
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  const codeLength = target.kind === "email" ? EMAIL_OTP_LENGTH : OTP_LENGTH;
  const closedHeading = useRef<HTMLHeadingElement>(null);
  // The page was replaced after a tap: screen readers continue at its heading.
  useEffect(() => {
    if (step === "closed") closedHeading.current?.focus();
  }, [step]);

  const { containerRef: captchaRef, ...captcha } = useTurnstile({
    siteKey: turnstile.siteKey,
    locale,
  });
  const secondsLeft = resendSecondsLeft(sentAt, now);
  const country = countries.find((c) => c.isoCode === iso) ?? countries[0];

  // Fetch the Supabase client shortly after the page is interactive, so the first tap on "Send code"
  // does not wait for it. It stays off the critical path (first paint, LCP, TBT).
  useEffect(() => {
    const id = window.setTimeout(() => void loadBrowserClient().catch(() => undefined), 1200);
    return () => window.clearTimeout(id);
  }, []);

  // Resend timer: tick once a second while it runs.
  useEffect(() => {
    if (step !== "otp" || secondsLeft <= 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step, secondsLeft]);

  function showError(code: SignInErrorCode, kind: "phone" | "email" | "google") {
    setFromGoogle(kind === "google");
    // Not a mistake to correct in the field but an answer: it gets a page of its own.
    if (code === "signup_closed" && kind !== "phone") {
      setError(null);
      setStep("closed");
    } else setError(code);
  }

  async function requestCode({ kind, value }: Target): Promise<boolean> {
    if (offline()) {
      setError("network");
      return false;
    }
    // Turnstile first (W2.5): the server refuses to send a code without a valid token. Without one the request
    // still goes out, with the reason, so that a broken check shows in our logs. The server then answers
    // captcha_failed, except to an accepted staging smoke run.
    const token = await captcha.getToken(captcha.failed ? 4_000 : 15_000);
    const turnstileError = token ? null : captcha.reason();
    let result: OtpRequestResult;
    try {
      result =
        kind === "email"
          ? await postEmailCodeRequest({
              email: value,
              turnstileToken: token,
              turnstileError,
              locale,
            })
          : await postOtpRequest({ phone: value, turnstileToken: token, turnstileError, locale });
    } catch {
      setError("network");
      return false;
    } finally {
      // Tokens are single-use: get a fresh one for the next request (resend, retry).
      captcha.consume();
    }
    if (!result.ok) {
      showError(result.error, kind);
      return false;
    }
    track("otp_requested");
    const sent = Date.now();
    setSentAt(sent);
    setNow(sent);
    return true;
  }

  function onSubmitPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!country || !isValidNationalNumber(country, national)) {
      setError("invalid_phone");
      return;
    }
    void sendFirstCode({ kind: "phone", value: nationalToE164(country, national) });
  }

  function onSubmitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    if (!looksLikeEmail(value)) {
      setFromGoogle(false);
      setError("invalid_email");
      return;
    }
    void sendFirstCode({ kind: "email", value });
  }

  async function sendFirstCode(to: Target) {
    if (busy.current || redirecting) return;
    setFromGoogle(false);
    busy.current = true;
    setPending(true);
    setError(null);
    track("signup_started");
    const ok = await requestCode(to);
    busy.current = false;
    setPending(false);
    if (ok) {
      setTarget(to);
      setCode("");
      setStatus("");
      setStep("otp");
    }
  }

  async function verify(token: string) {
    if (busy.current || redirecting) return;
    if (!isOtpCode(token, codeLength)) {
      setError(target.kind === "email" ? "invalid_email_code" : "invalid_code");
      return;
    }
    if (offline()) {
      setError("network");
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const supabase = await loadBrowserClient();
      const { data, error: authError } = await supabase.auth.verifyOtp(
        target.kind === "email"
          ? // "email" fits both a new address (signup) and an existing account (magiclink).
            { email: target.value, token, type: "email" }
          : { phone: target.value, token, type: "sms" },
      );
      if (authError) {
        setError(authErrorCode(authError, { step: "verify", method: target.kind }));
        setCode("");
        busy.current = false;
        setPending(false);
        return;
      }
      track("otp_verified");
      // Supabase user id only: never the phone number (docs/00-overview.md §13).
      if (data.user) identify(data.user.id);
    } catch (err) {
      setError(authErrorCode(err, { step: "verify", method: target.kind }));
      busy.current = false;
      setPending(false);
      return;
    }
    // A full navigation so the server sees the new session cookies on the very next request.
    setRedirecting(true);
    window.location.assign(continuePath(next));
  }

  /** Google's proof. Its one-time value is spent either way, so the button gets a new one. */
  async function signInWithGoogle({ token, nonce }: { token: string; nonce: string }) {
    if (busy.current || redirecting) return;
    busy.current = true;
    setPending(true);
    setError(null);
    track("signup_started");
    let failed: unknown = null;
    try {
      const supabase = await loadBrowserClient();
      const { data, error: authError } = await supabase.auth.signInWithIdToken({
        provider: "google",
        token,
        nonce,
      });
      failed = authError;
      if (data.user) identify(data.user.id);
    } catch (err) {
      failed = err;
    }
    if (!failed) {
      setRedirecting(true);
      window.location.assign(continuePath(next));
      return;
    }
    showError(authErrorCode(failed, { step: "verify", method: "google" }), "google");
    setGoogleAttempt((n) => n + 1);
    busy.current = false;
    setPending(false);
  }

  async function resend() {
    if (busy.current || secondsLeft > 0) return;
    busy.current = true;
    setPending(true);
    setError(null);
    setStatus("");
    setResending(true);
    const ok = await requestCode(target);
    setResending(false);
    busy.current = false;
    setPending(false);
    if (ok) {
      setCode("");
      setStatus(t("signIn.resent"));
    }
  }

  function goTo(to: Step) {
    setStep(to);
    setCode("");
    setError(null);
    setStatus("");
  }

  const text = country ? countryText(country) : null;
  const errorText = !error ? undefined : error === "captcha_failed" ? (
    turnstile.failed
  ) : error === "invalid_phone" && text ? (
    text.invalid
  ) : error === "phone_blocked" ? (
    <ContactText
      text={t("errors.phone_blocked", { brand, contact: CONTACT_MARKER })}
      contact={contact}
    />
  ) : error === "email_failed" || error === "email_verify_failed" ? (
    <ContactText
      text={t(`errors.${error}`, { brand, contact: CONTACT_MARKER })}
      contact={contact}
    />
  ) : googleClientId && (error === "email_day_limit" || error === "email_month_limit") ? (
    t(`errors.${error}_google`)
  ) : (
    t(`errors.${error}`, { brand })
  );
  const googleError = fromGoogle || error === "google_unavailable";
  // The widget lives outside both steps so its token survives the step change (resend needs it).
  const widget = (
    <div
      ref={captchaRef}
      aria-label={turnstile.label}
      role="group"
      className="min-h-0 scroll-my-6 empty:hidden"
      data-testid="turnstile"
    />
  );
  const picker: PhoneInputCountry[] | undefined =
    countries.length > 1
      ? countries.map((c) => ({
          value: c.isoCode,
          label: countryText(c).name,
          dialCode: dialCode(c),
        }))
      : undefined;

  const notes = (
    <>
      {methods.inviteOnly ? (
        <p data-testid="invite-only" className="rounded-card bg-sand p-3 text-sm">
          {t("signIn.inviteOnly", { brand })}
        </p>
      ) : null}
      {abroad ? (
        <p data-testid="abroad-note" className="rounded-card bg-sand p-3 text-sm">
          <strong className="font-medium">{t("signIn.abroadTitle")}</strong>{" "}
          {t("signIn.abroadBody", { brand })}
        </p>
      ) : null}
    </>
  );
  const terms = (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted">{t("signIn.terms", { brand })}</p>
      <LegalLinks />
    </div>
  );

  const form =
    step === "closed" ? (
      <section key="closed" data-testid="signup-closed" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 ref={closedHeading} tabIndex={-1} className="text-title outline-none">
            {t("signIn.closedTitle")}
          </h1>
          <p className="text-body text-muted">{t("signIn.closedBody", { brand })}</p>
          <p className="text-body text-muted">
            <ContactText
              text={t("signIn.closedHelp", { contact: CONTACT_MARKER })}
              contact={contact}
            />
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Button size="lg" fullWidth onClick={() => goTo("main")}>
            {t("signIn.closedAgain")}
          </Button>
          <Button asChild variant="ghost" fullWidth>
            <Link href="/">{t("signIn.closedHome")}</Link>
          </Button>
        </div>
      </section>
    ) : step === "unavailable" ? (
      <section key="unavailable" data-testid="sign-in-unavailable" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("signIn.unavailableTitle")}</h1>
          <p className="text-body text-muted">{t("signIn.unavailableBody")}</p>
        </div>
        <Button size="lg" fullWidth onClick={() => window.location.reload()}>
          {t("signIn.unavailableRetry")}
        </Button>
      </section>
    ) : step === "main" ? (
      <div key="main" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("signIn.headingAny")}</h1>
          <p className="text-body text-muted">{t("signIn.introAny")}</p>
        </div>
        {notes}
        {googleClientId ? (
          <div className="flex flex-col gap-2">
            <GoogleButton
              clientId={googleClientId}
              locale={locale}
              label={t("signIn.googleLabel")}
              attempt={googleAttempt}
              busy={pending || redirecting}
              onCredential={(proof) => void signInWithGoogle(proof)}
              onUnavailable={() => setError("google_unavailable")}
            />
            {error && (googleError || !methods.email) ? (
              <p role="alert" className="text-sm font-medium text-accent-text">
                {errorText}
              </p>
            ) : null}
          </div>
        ) : null}
        {googleClientId && methods.email ? (
          <p className="flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
            {t("signIn.or")}
          </p>
        ) : null}
        {methods.email ? (
          <form noValidate onSubmit={onSubmitEmail} className="flex flex-col gap-4">
            <Input
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              // An address is always written left to right.
              dir="ltr"
              maxLength={254}
              label={t("signIn.emailLabel")}
              hint={t("signIn.emailHint")}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError(null);
              }}
              error={googleError ? undefined : errorText}
              required
            />
            <Button
              type="submit"
              size="lg"
              fullWidth
              // Google's proof is being checked, or a code is on its way: one thing at a time.
              loading={pending || redirecting}
            >
              {redirecting ? t("signIn.redirecting") : t("signIn.sendCode")}
            </Button>
          </form>
        ) : null}
        {inAppBrowser && methods.googleClientId && methods.email ? <InAppNote /> : null}
        {methods.phone ? (
          <Button
            variant="ghost"
            fullWidth
            data-testid="use-phone"
            disabled={pending || redirecting}
            onClick={() => goTo("phone")}
          >
            {t("signIn.usePhone")}
          </Button>
        ) : null}
        {terms}
      </div>
    ) : step === "phone" ? (
      <form key="phone" noValidate onSubmit={onSubmitPhone} className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("signIn.heading")}</h1>
          <p className="text-body text-muted">{t("signIn.intro")}</p>
        </div>
        {notes}
        <PhoneInput
          name="phone"
          label={t("signIn.phoneLabel")}
          hint={text?.hint ?? t("signIn.phoneHint")}
          countryCode={country ? dialCode(country) : undefined}
          maxDigits={country?.nationalMaxDigits}
          countries={picker}
          country={iso}
          onCountryChange={(value) => {
            const chosen = countries.find((c) => c.isoCode === value);
            if (!chosen) return;
            setIso(chosen.isoCode);
            setNational((current) => current.slice(0, chosen.nationalMaxDigits));
            if (error) setError(null);
          }}
          value={national}
          onValueChange={(value) => {
            setNational(value);
            if (error) setError(null);
          }}
          error={errorText}
          autoFocus
          required
        />
        <Button type="submit" size="lg" fullWidth loading={pending}>
          {t("signIn.sendCode")}
        </Button>
        {hasMain ? (
          <Button variant="ghost" fullWidth disabled={pending} onClick={() => goTo("main")}>
            {t("signIn.otherWays")}
          </Button>
        ) : null}
        {terms}
      </form>
    ) : (
      <form
        key="otp"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void verify(code);
        }}
        className="flex flex-col gap-6"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("signIn.otpHeading")}</h1>
          <p className="text-body text-muted">
            {target.kind === "email"
              ? t.rich("signIn.sentToEmail", { email: target.value, ltr })
              : t.rich("signIn.sentTo", { phone: formatPhone(target.value, countries), ltr })}
          </p>
        </div>
        <OtpInput
          name="code"
          length={codeLength}
          value={code}
          onValueChange={(value) => {
            setCode(value);
            if (error) setError(null);
          }}
          onComplete={(value) => void verify(value)}
          error={errorText}
          disabled={redirecting || resending}
          autoFocus
        />
        <Button type="submit" size="lg" fullWidth loading={pending || redirecting}>
          {redirecting ? t("signIn.redirecting") : t("signIn.verify")}
        </Button>
        <div className="flex flex-col items-stretch gap-2">
          <Button
            variant="secondary"
            fullWidth
            disabled={secondsLeft > 0 || redirecting}
            onClick={() => void resend()}
          >
            {secondsLeft > 0
              ? t.rich("signIn.resendIn", { time: formatCountdown(secondsLeft), ltr })
              : t("signIn.resend")}
          </Button>
          <Button
            variant="ghost"
            fullWidth
            disabled={redirecting}
            onClick={() => goTo(target.kind === "email" ? "main" : "phone")}
          >
            {t(target.kind === "email" ? "signIn.changeEmail" : "signIn.changeNumber")}
          </Button>
        </div>
        <p role="status" aria-live="polite" className="text-sm text-muted">
          {status}
        </p>
      </form>
    );

  return (
    <div className="flex flex-col gap-4">
      {form}
      {widget}
    </div>
  );
}
