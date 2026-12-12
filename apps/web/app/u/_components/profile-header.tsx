import { Avatar, VerifiedBadge } from "@mahol/ui";
import { MapPin, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The top of S9 (own profile and /u/<id>): a large avatar, the first name, and the few facts
 * that build trust (city, reliability, verified host). The name is the page heading on /u/<id>.
 */
export function ProfileHeader({
  name,
  photoUrl,
  city,
  reliability,
  verified,
  nameAs: NameTag = "h1",
  nameTestId,
  children,
}: {
  name: string;
  photoUrl?: string | null;
  city: string | null;
  reliability: string | null;
  verified: boolean;
  nameAs?: "h1" | "p";
  nameTestId: string;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={name}
      className="flex flex-col items-center gap-4 rounded-card border border-line bg-surface p-6 text-center"
    >
      <Avatar person={{ name, photoUrl }} size="xl" />
      <div className="flex min-w-0 flex-col items-center gap-2">
        <NameTag className="text-title break-words" data-testid={nameTestId}>
          {name}
        </NameTag>
        {verified ? <VerifiedBadge /> : null}
      </div>
      {city || reliability ? (
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-meta text-muted">
          {city ? (
            <li className="inline-flex items-center gap-1.5">
              <MapPin aria-hidden="true" className="size-4" />
              {city}
            </li>
          ) : null}
          {reliability ? (
            <li className="inline-flex items-center gap-1.5">
              <ShieldCheck aria-hidden="true" className="size-4" />
              {reliability}
            </li>
          ) : null}
        </ul>
      ) : null}
      {children}
    </section>
  );
}
