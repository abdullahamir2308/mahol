import type { Locale } from "@mahol/i18n";
import { dirOf } from "@mahol/i18n";
import { render, type RenderOptions, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { StoryProviders } from "./providers";

/** Renders `ui` inside the same providers the app and stories use (messages, direction, toasts, time zone). */
export function renderUi(
  ui: ReactElement,
  options: { locale?: Locale; now?: Date } & Omit<RenderOptions, "wrapper"> = {},
): RenderResult {
  const { locale = "en", now, ...rest } = options;
  const result = render(ui, {
    wrapper: ({ children }) => (
      <StoryProviders locale={locale} now={now}>
        <div dir={dirOf(locale)} lang={locale}>
          {children}
        </div>
      </StoryProviders>
    ),
    ...rest,
  });
  return result;
}
