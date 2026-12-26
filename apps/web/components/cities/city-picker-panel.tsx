"use client";

import {
  CITY_REQUEST_NAME_MAX,
  cleanCityName,
  groupCities,
  isCityRequestName,
  searchCities,
  type CityEntry,
  type CityGroup,
} from "@mahol/core";
import { Button, Input, SkeletonGroup, SkeletonText } from "@mahol/ui";
import { Check, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { requestCityAction } from "./actions";
import type { CityRequestNote } from "./city-sheet";

type Load =
  { state: "loading" } | { state: "failed" } | { state: "ready"; cities: readonly CityEntry[] };

async function fetchCities(signal: AbortSignal): Promise<CityEntry[]> {
  const response = await fetch("/api/cities", { signal });
  if (!response.ok) throw new Error(`cities: ${response.status}`);
  return ((await response.json()) as { cities: CityEntry[] }).cities;
}

/**
 * The content of the city sheet: search field, grouped list, and (where people say where they live) "My city
 * isn't listed": type its name, then pick the nearest city from the same list. That choice is the answer to the
 * field; the request is sent on the side and never holds anyone up.
 */
export function CityPickerPanel({
  value,
  onSelect,
  onRequest,
}: {
  value: string;
  onSelect: (city: CityEntry) => void;
  onRequest?: (note: CityRequestNote) => void;
}) {
  const t = useTranslations("cities");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  /** Null: choosing from the list. Otherwise the name of the city that isn't on it. */
  const [missing, setMissing] = useState<{ name: string; named: boolean; error: boolean } | null>(
    null,
  );

  useEffect(() => {
    const abort = new AbortController();
    fetchCities(abort.signal).then(
      (cities) => setLoad({ state: "ready", cities }),
      () => {
        if (!abort.signal.aborted) setLoad({ state: "failed" });
      },
    );
    return () => abort.abort();
  }, [attempt]);

  if (load.state === "failed") {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-body">
          {t("loadFailed")}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setLoad({ state: "loading" });
            setAttempt((n) => n + 1);
          }}
        >
          {t("retry")}
        </Button>
      </div>
    );
  }
  if (load.state === "loading") {
    return (
      <SkeletonGroup>
        <SkeletonText lines={6} />
      </SkeletonGroup>
    );
  }

  if (missing && !missing.named) {
    const next = () => {
      const name = cleanCityName(missing.name);
      if (isCityRequestName(name)) setMissing({ name, named: true, error: false });
      else setMissing({ ...missing, error: true });
    };
    return (
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted">{t("request.intro")}</p>
        <Input
          label={t("request.name")}
          value={missing.name}
          maxLength={CITY_REQUEST_NAME_MAX}
          autoComplete="off"
          autoFocus
          dir="auto"
          onChange={(e) => setMissing({ name: e.target.value, named: false, error: false })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            next();
          }}
          error={missing.error ? t("request.nameError") : undefined}
        />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => setMissing(null)}>
            {t("request.back")}
          </Button>
          <Button type="button" onClick={next}>
            {t("request.next")}
          </Button>
        </div>
      </div>
    );
  }

  const choose = (city: CityEntry) => {
    onSelect(city);
    if (!missing || !onRequest) return;
    const { name } = missing;
    requestCityAction({ name, nearestCityId: city.id }).then(
      (result) => onRequest({ name, sent: result.ok }),
      () => onRequest({ name, sent: false }),
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {missing ? (
        <p className="text-body" role="status">
          {t("request.nearest", { name: missing.name })}
        </p>
      ) : null}
      <CityList
        // A new question starts with an empty search and the keyboard in it.
        key={missing ? "nearest" : "own"}
        cities={load.cities}
        value={value}
        initialQuery={missing ? "" : query}
        onQuery={missing ? undefined : setQuery}
        onSelect={choose}
      />
      {missing ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setMissing({ ...missing, named: false })}
        >
          {t("request.back")}
        </Button>
      ) : onRequest ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setMissing({ name: query, named: false, error: false })}
        >
          {t("notListed")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Search field and list as one combobox (WAI-ARIA "list autocomplete"): the keyboard stays in the field, arrow
 * keys move through the cities, Enter chooses. By touch or with a screen reader, each city is an option to tap.
 */
function CityList({
  cities,
  value,
  initialQuery,
  onQuery,
  onSelect,
}: {
  cities: readonly CityEntry[];
  value: string;
  initialQuery: string;
  onQuery?: (query: string) => void;
  onSelect: (city: CityEntry) => void;
}) {
  const t = useTranslations("cities");
  const locale = useLocale() === "ur" ? "ur" : "en";
  const id = useId();
  const [query, setQuery] = useState(initialQuery);
  const searched = useDeferredValue(query);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const searching = searched.trim() !== "";

  const groups = useMemo<{ key: CityGroup["key"] | null; cities: CityEntry[] }[]>(
    () =>
      searching
        ? [{ key: null, cities: searchCities(cities, searched) }]
        : groupCities(cities, locale),
    [cities, searched, searching, locale],
  );
  const flat = useMemo(() => groups.flatMap((group) => group.cities), [groups]);
  const optionId = (city: CityEntry) => `${id}-${city.slug}`;

  useEffect(() => input.current?.focus(), []);

  function move(to: number) {
    const index = Math.max(0, Math.min(flat.length - 1, to));
    const city = flat[index];
    if (!city) return;
    setActive(index);
    document.getElementById(optionId(city))?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
        move(active + 1);
        break;
      case "ArrowUp":
        move(active - 1);
        break;
      case "PageDown":
        move(active + 8);
        break;
      case "PageUp":
        move(active - 8);
        break;
      case "Enter": {
        // Enter never sends the form behind the sheet. After typing it takes the best match.
        const city = flat[active] ?? (searching ? flat[0] : undefined);
        if (city) onSelect(city);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  const current = flat[active];
  const listId = `${id}-list`;
  const option = (city: CityEntry) => {
    const selected = city.id === value;
    return (
      // The keyboard is handled by the field above (aria-activedescendant).
      <div
        key={city.id}
        id={optionId(city)}
        role="option"
        aria-selected={selected}
        data-active={city === current ? "" : undefined}
        onClick={() => onSelect(city)}
        className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-tile px-3 text-body hover:bg-sand aria-selected:font-semibold data-[active]:bg-sand data-[active]:outline-2 data-[active]:-outline-offset-2 data-[active]:outline-accent"
      >
        <span className="min-w-0 break-words">
          {/* The space keeps Urdu letters from joining across the two names. */}
          {city[locale]}{" "}
          {/* Similar names exist (Mirpur, Mirpur Khas): a search shows where each one is. */}
          {searching && city.region ? (
            <span className="ms-1 text-meta font-normal text-muted">
              {t(`regions.${city.region}`)}
            </span>
          ) : null}
        </span>
        {selected ? <Check aria-hidden="true" className="size-5 shrink-0" /> : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 start-3 my-auto size-5 text-muted"
        />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={t("search")}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(current) : undefined}
          placeholder={t("searchPlaceholder")}
          value={query}
          maxLength={60}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(e) => {
            setQuery(e.target.value);
            onQuery?.(e.target.value);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          className="min-h-11 w-full rounded-input border border-muted bg-surface ps-10 pe-3 text-base text-ink placeholder:text-muted"
        />
      </div>
      <p role="status" className={searching ? "text-meta text-muted" : "sr-only"}>
        {t("count", { count: flat.length })}
      </p>
      <div
        id={listId}
        role="listbox"
        aria-label={t("list")}
        // Focusable so it can be scrolled with the keyboard too; the field is the way to choose.
        tabIndex={-1}
        className="-mx-2 max-h-[calc(85dvh-16rem)] overflow-y-auto overscroll-contain px-2 lg:max-h-[24rem]"
      >
        {groups.map(({ key, cities: members }) =>
          key === null ? (
            members.map(option)
          ) : (
            <div key={key} role="group" aria-labelledby={`${id}-${key}`}>
              <p
                id={`${id}-${key}`}
                role="presentation"
                className="sticky top-0 bg-surface px-3 pt-3 pb-1 text-meta font-medium text-muted"
              >
                {t(key === "focus" || key === "other" ? key : `regions.${key}`)}
              </p>
              {members.map(option)}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
