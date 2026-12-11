# @mahol/ui

Mahol design system: tokens (`tokens.ts`), Tailwind v4 preset (`preset.css`), React components (`src/`), Ladle stories.
Source of truth for visual style is `docs/design.md` §2.2 and `brand/`. Don't add colours, fonts or imagery.

## Using it in an app

```css
/* app/globals.css */
@import "tailwindcss";
@import "@mahol/ui/preset.css";
@source "../../../packages/ui/src"; /* workspace packages are not scanned automatically */
```

`next.config.ts` needs `transpilePackages: ["@mahol/ui", "@mahol/i18n"]` (the packages ship TypeScript source).
Wrap the app once in `<UiProvider dir={dirOf(locale)}>` (Radix direction + `useToast()`).

## Rules that keep the first load small and the UI correct

- **Server-safe (no client JS, work in Server Components):** `Badge`/`AudienceBadge`/`VerifiedBadge`, `SpotsMeter`, `AvatarStack`,
  `PlanCard`/`PlanCardSkeleton`, `EmptyState`, `Skeleton*`, `BottomNav`, `Mark`, `LoadingDots`, `buttonClassName()`.
  Pass `linkAs={Link}` to `PlanCard`/`BottomNav` for client-side navigation.
- **Client components:** `Button`, `IconButton`, `Input`, `PhoneInput`, `OtpInput`, `Select`, `Chip`/`ChipGroup`, `Sheet`, `Dialog`,
  `Tabs*`, `Toast`, `DateTimePicker`, `CostSplit`, `ErrorState`. For a link that looks like a button on a server page, use
  `<Link className={buttonClassName({ variant: "primary" })}>` instead of `Button` (no client JS).
- **Strings:** components read their own chrome text ("Close", "Loading", "3 spots left") from the `ui.*` catalog via next-intl.
  Server-safe components work out of the box in Server Components. Any component rendered inside a Client Component needs a
  `NextIntlClientProvider` above it (costs about 12 KB gzipped, so the shell route deliberately has none; add one per page or
  route group with `pickMessages(messages, ["ui", ...])`). Content text (titles, labels, errors) always comes from props.
- **RTL:** logical utilities only (`ms-`, `pe-`, `start-`, `text-start`); `src/logical-css.test.ts` fails the build on `ml-`, `left-`, etc.
  Keep phone numbers, OTP digits and `+N` counts left-to-right (`dir="ltr"`), and isolate times with `isolateLtr`.
- **Dates and money:** Asia/Karachi and whole PKR (`@mahol/ui/lib/datetime`, `lib/cost`). Never let Tailwind opacity reduce text contrast.

## Commands

| | |
|---|---|
| `pnpm --filter @mahol/ui stories` | Ladle dev server (RTL toggle, width switcher, axe panel) |
| `pnpm --filter @mahol/ui stories:build` | static build into `dist/ladle` |
| `pnpm --filter @mahol/ui test` | Vitest + Testing Library + axe (jsdom) for every component and every story |
| `pnpm --filter @mahol/ui a11y:stories` | axe WITH colour contrast in Chromium over all stories (needs `stories:build`) |
| `pnpm --filter @mahol/ui screenshots` | Playwright screenshots into `__screenshots__/` (needs `stories:build`) |
| `pnpm --filter @mahol/ui build:theme` | regenerate `theme.css` after editing `tokens.ts` (a test fails if stale) |
| `node scripts/shell-check.mjs <url>` | real-browser check of the running app shell (axe, RTL, nav, offline) |

Every component has `Default`, `Loading`, `Empty`, `Error`, `Rtl` and `LongText` stories; `src/stories.test.tsx` enforces it.
