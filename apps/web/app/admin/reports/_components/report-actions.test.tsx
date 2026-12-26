import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import type { ReportTargetType } from "@mahol/core";
import { UiProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("../actions", () => ({ moderateReportAction: vi.fn(), viewEvidenceAction: vi.fn() }));
const { ReportActions } = await import("./report-actions");

function render(
  locale: "en" | "ur",
  state: { targetType: ReportTargetType; targetGone: boolean; copyKept: boolean },
) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : ur}>
      <UiProvider dir={locale === "en" ? "ltr" : "rtl"}>
        <ReportActions
          reportId="r"
          offenderId={null}
          offenderName={null}
          planTitle={null}
          accountDeleted={false}
          contact={{ address: null, placeholder: "x" }}
          linkedBan={null}
          {...state}
        />
      </UiProvider>
    </NextIntlClientProvider>,
  );
}

describe("ReportActions: the kept copy on the card", () => {
  it.each([
    ["message", true, true, "open"],
    ["message", true, false, "removed"],
    ["plan", true, false, "removed"],
    ["plan", false, true, "open"],
    ["user", false, false, "removedReported"],
    ["message", false, false, "nothing"],
  ] as const)("%s, gone: %s, kept: %s -> %s", (targetType, targetGone, copyKept, shown) => {
    for (const locale of ["en", "ur"] as const) {
      const html = render(locale, { targetType, targetGone, copyKept });
      const words = (locale === "en" ? en : ur).admin.reports.evidence;
      expect(html.includes('data-testid="open-evidence"')).toBe(shown === "open");
      expect(html.includes(words.removed)).toBe(shown === "removed");
      expect(html.includes(words.removedReported)).toBe(shown === "removedReported");
    }
  });
});
