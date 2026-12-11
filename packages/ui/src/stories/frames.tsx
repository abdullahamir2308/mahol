import { dirOf, type Locale } from "@mahol/i18n";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { StoryProviders } from "../testing/providers";
import { FIXED_NOW } from "./fixtures";

/**
 * Phone-width canvas used by every story: providers (messages, direction, toasts), a 390px column on the
 * cream canvas, and `dir`/`lang` set for the locale. `locale="ur"` gives the RTL + Noto Naskh Arabic view.
 */
export function Frame({
  locale = "en",
  width = 390,
  className,
  children,
}: {
  locale?: Locale;
  /** px. 360 is the narrowest phone we support. */
  width?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <StoryProviders locale={locale} now={FIXED_NOW}>
      <div
        dir={dirOf(locale)}
        lang={locale}
        data-story-frame={locale}
        style={{ maxWidth: width }}
        className={cn("mx-auto flex w-full flex-col gap-4 bg-canvas p-4 text-ink", className)}
      >
        {children}
      </div>
    </StoryProviders>
  );
}

/**
 * An Urdu/RTL block inside an English story (for "long text" comparisons side by side). It switches the intl
 * provider too, so catalog strings ("3 spots left", dates, "Close") are Urdu, not just the text direction.
 */
export function Urdu({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <StoryProviders locale="ur" now={FIXED_NOW}>
      <div dir="rtl" lang="ur" className={className}>
        {children}
      </div>
    </StoryProviders>
  );
}

/** Small grey caption above a group inside a story. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted" lang="en" dir="ltr">
        {title}
      </h2>
      {children}
    </section>
  );
}
