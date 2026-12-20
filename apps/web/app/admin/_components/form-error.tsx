import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

/** An error line with an icon, announced to assistive tech; never colour alone. */
export function FormError({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="flex items-start gap-1.5 text-sm font-medium text-accent-text"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
