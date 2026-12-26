"use client";

import { Button, Input, Select, type SelectOption } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import type { AdminActionResult } from "../_lib/result";
import { FormError } from "./form-error";

export type SearchField =
  | { kind: "text"; name: string; label: string; value: string; hint?: string; maxLength?: number }
  | {
      kind: "select";
      name: string;
      label: string;
      value: string;
      placeholder: string;
      options: readonly SelectOption[];
    };

const noSubscribe = () => () => {};

/**
 * A search form that submits with GET, so the filters live in the URL (shareable, and the back button
 * works). It keeps the typed values in state only to drive the controlled fields. An e-mail address must not
 * get into a URL: with `findByEmail`, a text with "@" goes to that action and the page opens with the ids. Until
 * the script has loaded nothing could stop the GET, so the button stays disabled (which blocks Enter too).
 */
export function SearchForm({
  action,
  fields,
  submitLabel,
  resetLabel,
  findByEmail,
  emailEmpty,
}: {
  action: string;
  fields: readonly SearchField[];
  submitLabel: string;
  resetLabel: string;
  findByEmail?: (input: { email: string }) => Promise<AdminActionResult<{ ids: string[] }>>;
  /** Shown when no one has the address. */
  emailEmpty?: string;
}) {
  const te = useTranslations("admin.errors");
  const router = useRouter();
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const ready = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.name, field.value])),
  );

  function submit(event: FormEvent) {
    setMessage(null);
    const email = fields
      .filter((field) => field.kind === "text")
      .map((field) => values[field.name] ?? "")
      .find((value) => value.includes("@"));
    if (!findByEmail || email === undefined) return;
    event.preventDefault();
    startTransition(async () => {
      let result;
      try {
        result = await findByEmail({ email });
      } catch {
        setMessage({ text: te("network"), error: true });
        return;
      }
      if (!result.ok) setMessage({ text: te(result.code), error: true });
      else if (result.ids.length === 0) setMessage({ text: emailEmpty ?? "", error: false });
      else router.push(`${action}?ids=${result.ids.join(",")}`);
    });
  }

  return (
    <form
      method="get"
      action={action}
      onSubmit={submit}
      role="search"
      className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end"
    >
      {fields.map((field) =>
        field.kind === "text" ? (
          <Input
            key={field.name}
            name={field.name}
            label={field.label}
            hint={field.hint}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={field.maxLength}
            value={values[field.name] ?? ""}
            onChange={(event) => setValues((v) => ({ ...v, [field.name]: event.target.value }))}
            className="lg:flex-1"
          />
        ) : (
          <Select
            key={field.name}
            name={field.name}
            label={field.label}
            placeholder={field.placeholder}
            options={field.options}
            value={values[field.name] ?? ""}
            onValueChange={(value) => setValues((v) => ({ ...v, [field.name]: value }))}
            className="lg:w-56"
          />
        ),
      )}
      <div className="flex gap-2">
        <Button type="submit" loading={pending} disabled={findByEmail !== undefined && !ready}>
          {submitLabel}
        </Button>
        <Button asChild variant="ghost">
          <a href={action}>{resetLabel}</a>
        </Button>
      </div>
      {message ? (
        <div className="lg:basis-full">
          {message.error ? (
            <FormError>{message.text}</FormError>
          ) : (
            <p role="status" className="text-meta">
              {message.text}
            </p>
          )}
        </div>
      ) : null}
    </form>
  );
}
