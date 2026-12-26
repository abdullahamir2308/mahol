"use client";

import { CITY_REGIONS } from "@mahol/core";
import type { CityRequestRow } from "@mahol/db";
import { Button, Input, Select, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Card } from "../../_components/card";
import { FormError } from "../../_components/form-error";
import { addCityAction, dismissCityRequestsAction } from "../actions";

type Request = Pick<CityRequestRow, "name" | "name_key" | "people"> & { near: string | null };

const EMPTY = { nameEn: "", nameUr: "", region: "", aliases: "" };
const FIELDS = ["name_en", "name_ur", "region", "aliases"] as const;
type FieldError = (typeof FIELDS)[number];

/** Cities people missed, with how many asked, and the form that adds a city (from a request or from nothing). */
export function CityRequests({ requests }: { requests: Request[] }) {
  const t = useTranslations("admin.settings");
  const tr = useTranslations("cities.regions");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [values, setValues] = useState(EMPTY);
  /** The request the form is answering; undefined: the form is closed. */
  const [answering, setAnswering] = useState<Request | null | undefined>(undefined);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function open(request: Request | null) {
    const urdu = request ? /\p{Script=Arabic}/u.test(request.name) : false;
    setValues({
      ...EMPTY,
      nameEn: request && !urdu ? request.name : "",
      nameUr: request && urdu ? request.name : "",
    });
    setAnswering(request);
    setError(null);
    setFieldError(null);
  }

  function run<T extends { ok: true } | { ok: false; code: string; fields?: string[] }>(
    action: () => Promise<T>,
    done: () => void,
  ) {
    setError(null);
    setFieldError(null);
    startTransition(async () => {
      let result;
      try {
        result = await action();
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        done();
        router.refresh();
        return;
      }
      const field = FIELDS.find((name) => result.fields?.includes(name));
      if (field) setFieldError(field);
      else setError(te(result.code as Parameters<typeof te>[0]));
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    run(
      () => addCityAction({ ...values, requestKey: answering?.name_key ?? null }),
      () => {
        toast({ title: t("addCity.done", { name: values.nameEn }), tone: "success" });
        setAnswering(undefined);
      },
    );
  }

  const set = (key: keyof typeof EMPTY) => (value: string) =>
    setValues((v) => ({ ...v, [key]: value }));
  const text = (field: FieldError) =>
    fieldError === field ? t(`addCity.errors.${field}`) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <Card data-testid="city-requests">
        {requests.length === 0 ? (
          <p className="text-body text-muted">{t("cityRequests.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {requests.map((request) => (
              <li
                key={request.name_key}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
              >
                <span className="flex min-w-0 flex-col">
                  {/* Typed by a user: shown as plain text, in its own direction. */}
                  <bdi className="text-body break-words">{request.name}</bdi>
                  <span className="text-meta text-muted">
                    {t("cityRequests.people", { count: request.people })}
                    {request.near ? ` · ${t("cityRequests.near", { city: request.near })}` : null}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    aria-label={t("cityRequests.addNamed", { name: request.name })}
                    onClick={() => open(request)}
                  >
                    {t("cityRequests.add")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    aria-label={t("cityRequests.dismissNamed", { name: request.name })}
                    onClick={() =>
                      run(
                        () => dismissCityRequestsAction({ requestKey: request.name_key }),
                        () => toast({ title: t("cityRequests.dismissed"), tone: "success" }),
                      )
                    }
                  >
                    {t("cityRequests.dismiss")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {error && answering === undefined ? <FormError>{error}</FormError> : null}
      </Card>

      {answering === undefined ? (
        <Button type="button" variant="secondary" className="self-start" onClick={() => open(null)}>
          {t("addCity.title")}
        </Button>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          aria-labelledby="add-city-heading"
          className="flex max-w-xl flex-col gap-4"
        >
          <h3 id="add-city-heading" className="text-heading">
            {t("addCity.title")}
          </h3>
          <Input
            name="nameEn"
            label={t("addCity.nameEn")}
            dir="ltr"
            maxLength={80}
            autoComplete="off"
            autoFocus
            value={values.nameEn}
            onChange={(e) => set("nameEn")(e.target.value)}
            error={text("name_en")}
          />
          <Input
            name="nameUr"
            label={t("addCity.nameUr")}
            dir="rtl"
            lang="ur"
            maxLength={80}
            autoComplete="off"
            value={values.nameUr}
            onChange={(e) => set("nameUr")(e.target.value)}
            error={text("name_ur")}
          />
          <Select
            name="region"
            label={t("addCity.region")}
            options={CITY_REGIONS.map((region) => ({ value: region, label: tr(region) }))}
            value={values.region}
            onValueChange={set("region")}
            error={text("region")}
          />
          <Input
            name="aliases"
            label={t("addCity.aliases")}
            hint={t("addCity.aliasesHint")}
            optional
            dir="auto"
            maxLength={400}
            autoComplete="off"
            value={values.aliases}
            onChange={(e) => set("aliases")(e.target.value)}
            error={text("aliases")}
          />
          {error ? <FormError>{error}</FormError> : null}
          <div className="flex gap-3">
            <Button type="submit" loading={pending}>
              {t("addCity.submit")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => setAnswering(undefined)}
            >
              {t("addCity.cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
