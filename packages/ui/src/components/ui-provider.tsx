"use client";

import { DirectionProvider } from "@radix-ui/react-direction";
import type { ReactNode } from "react";
import { ToastProvider } from "./toast-provider";

/**
 * Put once near the root of the app. `dir` comes from the server (`dirOf(locale)` in @mahol/i18n), so
 * Radix components (Tabs arrow keys, Dialog portals) follow RTL, and `useToast()` works everywhere.
 * It does not import next-intl, so it adds almost nothing to the first load.
 */
export function UiProvider({ dir, children }: { dir: "ltr" | "rtl"; children: ReactNode }) {
  return (
    <DirectionProvider dir={dir}>
      <ToastProvider>{children}</ToastProvider>
    </DirectionProvider>
  );
}
