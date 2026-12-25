import { LEGAL_PATHS } from "@/lib/auth-paths";
import { useTranslations } from "next-intl";
import Link from "next/link";

const LINKS = [
  { slug: "terms", href: LEGAL_PATHS.terms },
  { slug: "privacy", href: LEGAL_PATHS.privacy },
  { slug: "guidelines", href: LEGAL_PATHS.guidelines },
] as const;

/**
 * Links to the three legal pages (terms, privacy, community guidelines). Used in the landing footer,
 * on sign-in, in Settings and at the foot of every legal page. Needs the `legalLinks` catalog
 * namespace; works in server and client components.
 */
export function LegalLinks({ className }: { className?: string }) {
  const t = useTranslations("legalLinks");
  return (
    <nav aria-label={t("navLabel")} className={className} data-testid="legal-links">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-meta">
        {LINKS.map(({ slug, href }) => (
          <li key={slug}>
            <Link
              href={href}
              className="inline-flex min-h-11 items-center rounded-input text-muted underline underline-offset-4 outline-offset-2 hover:text-ink"
            >
              {t(slug)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
