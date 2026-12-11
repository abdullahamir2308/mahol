"use client";

import { Overlay, type OverlayProps } from "./overlay";

export type DialogProps = OverlayProps;

/** Centred modal dialog for confirmations and short forms (cancel membership, report, discard draft). */
export function Dialog(props: DialogProps) {
  return <Overlay variant="dialog" {...props} />;
}
