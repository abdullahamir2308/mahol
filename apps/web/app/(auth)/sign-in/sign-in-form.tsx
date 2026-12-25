"use client";

import {
  dialCode,
  formatPhone,
  isOtpCode,
  isValidNationalNumber,
  nationalToE164,
  type PhoneCountry,
} from "@mahol/core";
import { Button, OtpInput, PhoneInput, type PhoneInputCountry } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { LegalLinks } from "../../(legal)/_components/legal-links";
import { CONTACT_MARKER, ContactText } from "../account-status/_components/contact-address";
import type { ContactInfo } from "../account-status/_lib/contact";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authErrorCode, formatCountdown, resendSecondsLeft } from "../../../lib/auth-errors";
import { identify, track } from "../../../lib/analytics";
import { continuePath } from "../../../lib/auth-paths";
import { phoneCountryText, type AuthTextSource } from "../../../lib/phone-country-text";
import { postOtpRequest, type OtpRequestResult, type SignInErrorCode } from "./otp-request";
import { useTurnstile } from "./turnstile";
// Type only: the module itself is loaded on demand (see loadBrowserClient).
import type { createSupabaseBrowserClient } from "../../../lib/supabase/client";

type Step = "phone" | "otp";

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
 * S2: phone (enabled countries, +92 only today) -> 6-digit SMS code -> /auth/continue?next=... (onboarding or the destination).
 * OTP calls go from the browser straight to Supabase Auth, so Auth's per-IP limits apply per user,
 * and the session is stored in cookies (@supabase/ssr) for the server to read.
 */
export function SignInForm({
  next,
  locale,
  countries,
  contact,
  turnstile,
}: {
  next: string;
  locale: string;
  /** Enabled sign-in countries (database config), in display order. At least one. */
  countries: readonly PhoneCountry[];
  /** Where to write for help (the blocked-number message); a marked placeholder until it is known. */
  contact: ContactInfo;
  /** Cloudflare Turnstile site key and its strings (catalog namespace `safety.turnstile`). */
  turnstile: { siteKey: string | null; label: string; failed: string };
}) {
  const t = useTranslations("auth");
  const brand = useTranslations("brand")("name");
  // Country strings are looked up by keys that come from the database.
  const countryText = (c: PhoneCountry) => phoneCountryText(t as unknown as AuthTextSource, c);

  const [step, setStep] = useState<Step>("phone");
  const [iso, setIso] = useState(countries[0]?.isoCode ?? "");
  const [national, setNational] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPending] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<SignInErrorCode | null>(null);
  const [status, setStatus] = useState("");
  const busy = useRef(false);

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

  async function requestCode(e164: string): Promise<boolean> {
    if (offline()) {
      setError("network");
      return false;
    }
    // Turnstile first (W2.5): the server refuses to text a code without a valid token. A widget that
    // gave no token is refused here. With no widget at all (no site key) the request goes without a
    // token and the server decides: captcha_failed, except an accepted staging smoke run.
    const token = await captcha.getToken(captcha.failed ? 4_000 : 15_000);
    if (!token && turnstile.siteKey) {
      captcha.consume();
      setError("captcha_failed");
      return false;
    }
    let result: OtpRequestResult;
    try {
      result = await postOtpRequest({ phone: e164, turnstileToken: token, locale });
    } catch {
      setError("network");
      return false;
    } finally {
      // Tokens are single-use: get a fresh one for the next request (resend, retry).
      captcha.consume();
    }
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    track("otp_requested");
    const sent = Date.now();
    setSentAt(sent);
    setNow(sent);
    return true;
  }

  async function onSubmitPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    if (!country || !isValidNationalNumber(country, national)) {
      setError("invalid_phone");
      return;
    }
    const e164 = nationalToE164(country, national);
    busy.current = true;
    setPending(true);
    setError(null);
    track("signup_started");
    const ok = await requestCode(e164);
    busy.current = false;
    setPending(false);
    if (ok) {
      setPhone(e164);
      setCode("");
      setStatus("");
      setStep("otp");
    }
  }

  async function verify(token: string) {
    if (busy.current || redirecting) return;
    if (!isOtpCode(token)) {
      setError("invalid_code");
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
      const { data, error: authError } = await supabase.auth.verifyOtp({
        phone,
        token,
        type: "sms",
      });
      if (authError) {
        setError(authErrorCode(authError, { step: "verify" }));
        setCode("");
        busy.current = false;
        setPending(false);
        return;
      }
      track("otp_verified");
      // Supabase user id only: never the phone number (docs/00-overview.md §13).
      if (data.user) identify(data.user.id);
    } catch (err) {
      setError(authErrorCode(err, { step: "verify" }));
      busy.current = false;
      setPending(false);
      return;
    }
    // A full navigation so the server sees the new session cookies on the very next request.
    setRedirecting(true);
    window.location.assign(continuePath(next));
  }

  async function resend() {
    if (busy.current || secondsLeft > 0) return;
    busy.current = true;
    setPending(true);
    setError(null);
    setStatus("");
    const ok = await requestCode(phone);
    busy.current = false;
    setPending(false);
    if (ok) {
      setCode("");
      setStatus(t("signIn.resent"));
    }
  }

  function changeNumber() {
    setStep("phone");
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
  ) : (
    t(`errors.${error}`, { brand })
  );
  // The widget lives outside both steps so its token survives the step change (resend needs it).
  const widget = (
    <div
      ref={captchaRef}
      aria-label={turnstile.label}
      role="group"
      className="min-h-0 empty:hidden"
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

  const form =
    step === "phone" ? (
      <form key="phone" noValidate onSubmit={onSubmitPhone} className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("signIn.heading")}</h1>
          <p className="text-body text-muted">{t("signIn.intro")}</p>
        </div>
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
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted">{t("signIn.terms", { brand })}</p>
          <LegalLinks />
        </div>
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
            {t.rich("signIn.sentTo", { phone: formatPhone(phone, countries), ltr })}
          </p>
        </div>
        <OtpInput
          name="code"
          value={code}
          onValueChange={(value) => {
            setCode(value);
            if (error) setError(null);
          }}
          onComplete={(value) => void verify(value)}
          error={errorText}
          disabled={redirecting}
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
          <Button variant="ghost" fullWidth disabled={redirecting} onClick={changeNumber}>
            {t("signIn.changeNumber")}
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
