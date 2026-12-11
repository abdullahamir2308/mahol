import { buttonClassName } from "@mahol/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "../../../i18n/actions";

/**
 * Switches between English and Urdu. A plain <form> with a server action: no client JavaScript, works
 * before hydration, and the page comes back with the new `lang` and `dir` on <html>.
 * The button shows the OTHER language in its own script (اردو / English).
 */
export async function LanguageSwitcher() {
  const locale = await getLocale();
  const t = await getTranslations("locale");
  const target = locale === "ur" ? "en" : "ur";
  return (
    <form action={setLocale}>
      <input type="hidden" name="locale" value={target} />
      <button
        type="submit"
        lang={target}
        aria-label={t("switchTo", { language: t(target) })}
        className={buttonClassName({ variant: "ghost" })}
      >
        {t(target)}
      </button>
    </form>
  );
}
