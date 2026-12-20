"use client";

import {
  browserPushEnv,
  disablePush,
  enablePush,
  getPushState,
  type PushState,
} from "@/lib/push/client";
import { PREF_CATEGORIES, type NotificationPrefs, type PrefCategory } from "@mahol/core";
import { useToast } from "@mahol/ui";
import { BellRing } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { saveNotificationPrefsAction } from "../actions";
import { Switch } from "./switch";

type PushView = { state: "checking" } | { state: "busy"; was: "on" | "off" } | PushState;

function Row({
  title,
  description,
  control,
  titleId,
  descriptionId,
}: {
  title: string;
  description: string;
  control: React.ReactNode;
  titleId: string;
  descriptionId: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p id={titleId} className="text-body font-semibold text-ink">
          {title}
        </p>
        <p id={descriptionId} className="text-meta text-muted">
          {description}
        </p>
      </div>
      {control}
    </div>
  );
}

/**
 * Settings → Notifications (S18): the push switch for this device and the four categories.
 * The permission prompt only ever appears from the push switch's own tap (`enablePush`), never on
 * page load.
 */
export function NotificationSettings({ initialPrefs }: { initialPrefs: NotificationPrefs }) {
  const t = useTranslations("notifications.settings");
  const { toast } = useToast();
  const ids = useId();
  const [push, setPush] = useState<PushView>({ state: "checking" });
  const [prefs, setPrefs] = useState(initialPrefs);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(prefs);

  useEffect(() => {
    let cancelled = false;
    void getPushState(browserPushEnv()).then((state) => {
      if (!cancelled) setPush(state);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function togglePush(next: boolean) {
    const env = browserPushEnv();
    setError(null);
    setPush({ state: "busy", was: next ? "off" : "on" });
    if (!next) {
      await disablePush(env);
      setPush(await getPushState(env));
      toast({ title: t("push.disabled"), tone: "success" });
      return;
    }
    const result = await enablePush(env);
    setPush(await getPushState(env));
    switch (result.status) {
      case "enabled":
        toast({ title: t("push.enabled"), tone: "success" });
        break;
      case "dismissed":
        toast({ title: t("push.dismissed") });
        break;
      case "not_signed_in":
        setError(t("push.notSignedIn"));
        break;
      case "denied":
      case "unsupported":
        // The state text under the switch already explains it.
        break;
      default:
        setError(t("push.error"));
    }
  }

  async function togglePref(category: PrefCategory, next: boolean) {
    const previous = latest.current;
    const updated = { ...previous, [category]: next };
    latest.current = updated;
    setPrefs(updated);
    setError(null);
    setSaving(true);
    try {
      const result = await saveNotificationPrefsAction(updated);
      if (result.status === "error") throw new Error(result.code);
      toast({ title: t("saved"), tone: "success" });
    } catch {
      latest.current = previous;
      setPrefs(previous);
      setError(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const pushOn = push.state === "on" || (push.state === "busy" && push.was === "on");
  const pushDisabled =
    push.state === "checking" ||
    push.state === "busy" ||
    push.state === "denied" ||
    push.state === "unsupported";
  const pushText =
    push.state === "checking"
      ? t("push.checking")
      : push.state === "denied"
        ? t("push.denied")
        : push.state === "unsupported"
          ? t("push.unsupported")
          : pushOn
            ? t("push.stateOn")
            : t("push.stateOff");

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={`${ids}-push`} className="flex flex-col gap-3">
        <h2 id={`${ids}-push`} className="sr-only">
          {t("push.title")}
        </h2>
        <div className="rounded-card border border-line bg-surface" data-testid="push-card">
          <div className="flex items-start gap-3 p-4 pb-0">
            <span
              aria-hidden="true"
              className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sand text-ink"
            >
              <BellRing className="size-5" />
            </span>
            <p className="text-meta text-muted">{t("push.description")}</p>
          </div>
          <Row
            title={t("push.switchLabel")}
            description={pushText}
            titleId={`${ids}-push-title`}
            descriptionId={`${ids}-push-state`}
            control={
              <Switch
                checked={pushOn}
                onCheckedChange={(next) => void togglePush(next)}
                labelledBy={`${ids}-push-title`}
                describedBy={`${ids}-push-state`}
                disabled={pushDisabled}
                busy={push.state === "busy"}
                testId="push-switch"
              />
            }
          />
        </div>
      </section>

      <section aria-labelledby={`${ids}-cats`} className="flex flex-col gap-3">
        <h2 id={`${ids}-cats`} className="text-heading">
          {t("categories.title")}
        </h2>
        <div className="divide-y divide-line rounded-card border border-line bg-surface">
          {PREF_CATEGORIES.map((category) => (
            <Row
              key={category}
              title={t(`categories.${category}.title`)}
              description={t(`categories.${category}.description`)}
              titleId={`${ids}-${category}-title`}
              descriptionId={`${ids}-${category}-desc`}
              control={
                <Switch
                  checked={prefs[category]}
                  onCheckedChange={(next) => void togglePref(category, next)}
                  labelledBy={`${ids}-${category}-title`}
                  describedBy={`${ids}-${category}-desc`}
                  disabled={saving}
                  testId={`pref-${category}`}
                />
              }
            />
          ))}
        </div>
        <p className="text-meta text-muted">{t("always")}</p>
        <p className="text-meta text-muted">{t("quietHours")}</p>
      </section>

      {error ? (
        <p role="alert" className="text-meta font-medium text-accent-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
