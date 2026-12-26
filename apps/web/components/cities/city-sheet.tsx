"use client";

import type { CityEntry } from "@mahol/core";
import { LazySheet, type LazySheetProps, SkeletonGroup, SkeletonText } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useState } from "react";

const loadPanel = () => import("./city-picker-panel");
const Panel = lazy(() => loadPanel().then((m) => ({ default: m.CityPickerPanel })));

/** What the person asked for when their city isn't on the list, for the message under the field. */
export interface CityRequestNote {
  name: string;
  sent: boolean;
}

/**
 * The one city picker (sign-up, profile, create, Discover): a sheet with a search field and the grouped list.
 * Its code and the list itself load when it is opened (or about to be), so a page only pays for the button.
 */
export function CitySheet({
  trigger,
  value,
  onSelect,
  onRequest,
}: {
  trigger: LazySheetProps["trigger"];
  /** Id of the chosen city. */
  value: string;
  onSelect: (city: CityEntry) => void;
  /** Set where people say where they live: adds "My city isn't listed". */
  onRequest?: (note: CityRequestNote) => void;
}) {
  const t = useTranslations("cities");
  const [open, setOpen] = useState(false);
  return (
    <span
      className="contents"
      onPointerEnter={() => void loadPanel()}
      onFocus={() => void loadPanel()}
    >
      <LazySheet
        open={open}
        onOpenChange={setOpen}
        title={t("title")}
        className="h-[85dvh] lg:h-[min(85dvh,44rem)]"
        trigger={trigger}
      >
        <Suspense
          fallback={
            <SkeletonGroup>
              <SkeletonText lines={6} />
            </SkeletonGroup>
          }
        >
          <Panel
            value={value}
            onSelect={(city) => {
              onSelect(city);
              setOpen(false);
            }}
            onRequest={onRequest}
          />
        </Suspense>
      </LazySheet>
    </span>
  );
}
