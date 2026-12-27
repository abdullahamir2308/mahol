import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { DEFAULT_PHONE_COUNTRIES } from "@mahol/core";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SignInMethods } from "@/lib/auth-sign-in-methods";
import { GoogleButton } from "./google-button";
import { SignInForm } from "./sign-in-form";

const NONE: SignInMethods = { phone: false, email: false, googleClientId: null, inviteOnly: false };

function render(methods: Partial<SignInMethods>, locale: "en" | "ur" = "en") {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "ur" ? ur : en}>
      <SignInForm
        next="/"
        locale={locale}
        countries={DEFAULT_PHONE_COUNTRIES}
        methods={{ ...NONE, ...methods }}
        inAppBrowser={false}
        abroad={false}
        contact={{ address: null, placeholder: "contact" }}
        turnstile={{ siteKey: null, label: "", failed: "" }}
      />
    </NextIntlClientProvider>,
  );
}

describe("what the page offers first", () => {
  it.each(["en", "ur"] as const)("%s: no way is on: it says so, and shows no form", (locale) => {
    const html = render({}, locale);
    const { signIn } = (locale === "ur" ? ur : en).auth;
    expect(html).toContain('data-testid="sign-in-unavailable"');
    expect(html).toContain(signIn.unavailableRetry);
    expect(html).not.toContain("<input");
  });

  it("the phone form only where phone is the only way", () => {
    expect(render({ phone: true })).toContain('name="phone"');
    const both = render({ phone: true, email: true });
    expect(both).toContain('name="email"');
    expect(both).not.toContain('name="phone"');
  });
});

it("the Google button can't be used while another request runs", () => {
  const button = (busy: boolean) =>
    renderToStaticMarkup(
      <GoogleButton
        clientId="id"
        locale="en"
        label="Google"
        attempt={0}
        busy={busy}
        onCredential={() => {}}
        onUnavailable={() => {}}
      />,
    );
  expect(button(true)).toContain(" inert=");
  expect(button(false)).not.toContain(" inert=");
});
