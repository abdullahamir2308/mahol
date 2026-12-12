"use client";

import { Overlay, type OverlayProps } from "./overlay";

export type SheetProps = OverlayProps;

/**
 * Bottom sheet (share sheet, filters, pickers): anchored to the bottom edge so actions stay in the
 * thumb zone. Closes with the close button, Escape or a tap on the scrim. No drag-to-dismiss yet.
 */
export function Sheet(props: SheetProps) {
  return <Overlay variant="sheet" {...props} />;
}
