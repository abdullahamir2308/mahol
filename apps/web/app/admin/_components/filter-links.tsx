import { cn } from "@mahol/ui";
import Link from "next/link";

export interface FilterLink {
  key: string;
  href: string;
  label: string;
  active: boolean;
}

/** A row of links that filter a list (status tabs). Plain links: the filter lives in the URL. */
export function FilterLinks({ label, items }: { label: string; items: readonly FilterLink[] }) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-pill border px-4 text-base font-medium",
                item.active
                  ? "border-ink bg-ink text-canvas"
                  : "border-line bg-surface text-ink hover:bg-sand",
              )}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
