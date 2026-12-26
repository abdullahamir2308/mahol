"use client";

import { FILTER_WORD_MAX } from "@mahol/core";
import { Button, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { addFilterWordAction } from "../actions";

/** Adds one word or short phrase. The field stays ready for the next one. */
export function AddWordForm() {
  const t = useTranslations("admin.words.add");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [word, setWord] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await addFilterWordAction({ word });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("done"), tone: "success" });
        setWord("");
        router.refresh();
      } else if (result.code === "invalid_word" || result.code === "word_exists") {
        setFieldError(te(result.code));
      } else {
        setError(te(result.code));
      }
      input.current?.focus();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-4">
      <Input
        ref={input}
        name="word"
        label={t("label")}
        hint={t("hint")}
        dir="auto"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={FILTER_WORD_MAX}
        value={word}
        onChange={(event) => setWord(event.target.value)}
        error={fieldError ?? undefined}
      />
      {error ? <FormError>{error}</FormError> : null}
      <Button type="submit" className="self-start" loading={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
