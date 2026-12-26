"use client";

import type { AdminCityRow } from "@/lib/admin/queries";
import { searchCities } from "@mahol/core";
import { Input } from "@mahol/ui";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Card } from "../../_components/card";
import { LiveToggle } from "./live-toggle";

/** Every city with its two switches (open, focus) and a search: focus and closed cities first, then by name. */
export function CityList({ cities }: { cities: AdminCityRow[] }) {
  const t = useTranslations("admin.settings.cityList");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  // The order stays put while switches are used; it is worked out again when the page loads.
  const [order] = useState(() => {
    const place = (c: AdminCityRow) => (c.isFocus ? 0 : c.isLive ? 2 : 1);
    return new Map(
      [...cities].sort((a, b) => place(a) - place(b)).map((city, index) => [city.id, index]),
    );
  });
  const shown = useMemo(() => {
    const byId = new Map(cities.map((c) => [c.id, c]));
    const last = cities.length;
    const entries = [...cities]
      .sort((a, b) => (order.get(a.id) ?? last) - (order.get(b.id) ?? last))
      .map((c) => ({
        id: c.id,
        slug: c.slug,
        en: c.nameEn,
        ur: c.nameUr,
        region: c.region,
        aliases: c.aliases,
        focus: c.isFocus,
      }));
    return searchCities(entries, query).map((entry) => byId.get(entry.id)!);
  }, [cities, order, query]);

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        label={t("search")}
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <p role="status" className="text-meta text-muted" data-testid="cities-count">
        {t("count", {
          count: shown.length,
          open: shown.filter((c) => c.isLive).length,
          focus: shown.filter((c) => c.isFocus).length,
        })}
      </p>
      <Card
        className="max-h-[32rem] divide-y divide-line gap-0 overflow-y-auto py-1"
        data-testid="cities-card"
      >
        {shown.map((city) => {
          const name = locale === "ur" ? city.nameUr : city.nameEn;
          return (
            // The key carries the stored values, so a reload shows what the database holds.
            <div key={`${city.id}-${city.isLive}-${city.isFocus}`} className="flex flex-col py-1">
              <LiveToggle kind="city" id={city.id} name={name} initial={city.isLive} />
              <LiveToggle kind="focus" id={city.id} name={name} initial={city.isFocus} />
            </div>
          );
        })}
      </Card>
    </div>
  );
}
