"use client";

import { Sheet } from "@mahol/ui";
import { Ban, ChevronRight, Flag } from "lucide-react";

export type SafetyMenuKey = "reportUser" | "reportPlan" | "block";

/** The list inside SafetyMenu's sheet (loaded on demand). Rows are 56px tap targets. */
export default function SafetyMenuSheet({
  open,
  onOpenChange,
  title,
  items,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  items: { key: SafetyMenuKey; label: string; icon: "flag" | "ban" }[];
  onPick: (key: SafetyMenuKey) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title}>
      <ul className="flex flex-col divide-y divide-line">
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              onClick={() => onPick(item.key)}
              className="flex min-h-14 w-full items-center gap-3 py-2 text-start text-body font-medium text-ink outline-offset-2"
              data-testid={`safety-menu-${item.key}`}
            >
              {item.icon === "ban" ? (
                <Ban aria-hidden="true" className="size-5 shrink-0" />
              ) : (
                <Flag aria-hidden="true" className="size-5 shrink-0" />
              )}
              <span className="flex-1">{item.label}</span>
              <ChevronRight
                aria-hidden="true"
                className="size-5 shrink-0 text-muted rtl:rotate-180"
              />
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
