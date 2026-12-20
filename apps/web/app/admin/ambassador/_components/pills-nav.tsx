"use client";

import { cn } from "@mahol/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface PillItem {
  key: string;
  href: string;
  label: string;
}

/** Links to the pages of one section, drawn as pills. The page you are on is marked with aria-current. */
export function PillsNav({ label, items }: { label: string; items: readonly PillItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => {
          const active = pathname === item.href;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-pill border px-4 text-base font-medium",
                  active
                    ? "border-ink bg-ink text-canvas"
                    : "border-line bg-surface text-ink hover:bg-sand",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
