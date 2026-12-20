"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { ConfirmPanel as ConfirmPanelType } from "./confirm-panel";

/**
 * The confirm panel (dialog, forms and server actions) is only needed by a member in the 24 hours
 * before a plan, so it loads as its own chunk when it is rendered. The plan page is on a hard
 * JavaScript budget (docs/DECISIONS.md D-13) and logged-out visitors must not pay for it. The
 * server still renders it into the HTML, so nothing shifts when the chunk arrives.
 */
const ConfirmPanel = dynamic(() => import("./confirm-panel").then((module) => module.ConfirmPanel));

export function LazyConfirmPanel(props: ComponentProps<typeof ConfirmPanelType>) {
  return <ConfirmPanel {...props} />;
}
