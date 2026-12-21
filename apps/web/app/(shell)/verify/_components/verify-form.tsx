"use client";

import { VERIFICATION_KINDS, verificationObjectName, type VerificationKind } from "@mahol/core";
import { Button, cn } from "@mahol/ui";
import { Camera, CircleCheck, IdCard, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { submitVerificationAction } from "../actions";
import {
  browserCompressEnv,
  compressImage,
  CompressFailure,
  randomObjectId,
} from "../_lib/compress";

const BUCKET = "host-verifications";

type Slot =
  | { state: "empty" }
  | { state: "processing" }
  | { state: "ready"; blob: Blob; preview: string }
  | { state: "error"; message: string };

const EMPTY: Record<VerificationKind, Slot> = {
  front: { state: "empty" },
  back: { state: "empty" },
  selfie: { state: "empty" },
};

/**
 * S16 upload (W2.5): CNIC front, back and a selfie. Each photo is compressed on the phone (≤ 1600 px,
 * JPEG, EXIF dropped), uploaded to the private bucket under the user's own folder with their session
 * (storage RLS), then submitted for review. Nothing is uploaded until all three are ready.
 */
export function VerifyForm({ userId }: { userId: string }) {
  const t = useTranslations("verify");
  const router = useRouter();
  const [slots, setSlots] = useState(EMPTY);
  const [phase, setPhase] = useState<"idle" | "uploading" | "submitting">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const previews = useRef<string[]>([]);

  useEffect(
    () => () => {
      for (const url of previews.current) URL.revokeObjectURL(url);
    },
    [],
  );

  async function choose(kind: VerificationKind, file: File | undefined) {
    if (!file) return;
    setError(null);
    setSlots((s) => ({ ...s, [kind]: { state: "processing" } }));
    try {
      const { blob } = await compressImage(file, browserCompressEnv());
      const preview = URL.createObjectURL(blob);
      previews.current.push(preview);
      setSlots((s) => ({ ...s, [kind]: { state: "ready", blob, preview } }));
    } catch (err) {
      const code = err instanceof CompressFailure ? err.code : "decode";
      setSlots((s) => ({ ...s, [kind]: { state: "error", message: t(`errors.${code}`) } }));
    }
  }

  const allReady = VERIFICATION_KINDS.every((k) => slots[k].state === "ready");
  const busy = phase !== "idle";

  async function submit() {
    if (!allReady) {
      setError(t("errors.missing"));
      return;
    }
    setError(null);
    setPhase("uploading");
    setProgress(0);
    const paths = {} as Record<VerificationKind, string>;
    try {
      // Loaded when the photos are sent: supabase-js is about 65 KB gzipped and /verify is mostly reading.
      const { createSupabaseBrowserClient } = await import("@/lib/supabase/client");
      const supabase = createSupabaseBrowserClient();
      let done = 0;
      for (const kind of VERIFICATION_KINDS) {
        const slot = slots[kind];
        if (slot.state !== "ready") throw new Error("not ready");
        const path = verificationObjectName(userId, kind, randomObjectId());
        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, slot.blob, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
        if (uploadError) throw uploadError;
        paths[kind] = path;
        done += 1;
        setProgress(done);
      }
    } catch {
      setPhase("idle");
      setError(t("errors.upload"));
      return;
    }

    setPhase("submitting");
    try {
      const result = await submitVerificationAction({
        cnicFront: paths.front,
        cnicBack: paths.back,
        selfie: paths.selfie,
      });
      if (result.status === "error") {
        setPhase("idle");
        setError(result.message);
        return;
      }
      router.refresh();
    } catch {
      setPhase("idle");
      setError(t("errors.generic"));
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      aria-busy={busy || undefined}
    >
      <ol className="flex flex-col gap-3">
        {VERIFICATION_KINDS.map((kind, index) => {
          const slot = slots[kind];
          const inputId = `verify-${kind}`;
          const hintId = `${inputId}-hint`;
          return (
            <li
              key={kind}
              className={cn(
                "flex items-center gap-4 rounded-card border bg-surface p-3",
                slot.state === "error" ? "border-accent-text" : "border-line",
              )}
            >
              <div className="relative size-20 shrink-0 overflow-hidden rounded-thumb bg-sand">
                {slot.state === "ready" ? (
                  // A local blob preview: next/image can't optimise object URLs.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={slot.preview}
                    alt={t("preview", { label: t(`steps.${kind}.label`) })}
                    className="size-full object-cover"
                  />
                ) : (
                  <span
                    className="flex size-full items-center justify-center text-muted"
                    aria-hidden="true"
                  >
                    {kind === "selfie" ? (
                      <Camera className="size-7" />
                    ) : (
                      <IdCard className="size-7" />
                    )}
                  </span>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-body font-semibold text-ink">
                  <span className="num text-muted">{index + 1}.</span> {t(`steps.${kind}.label`)}
                </span>
                <span id={hintId} className="text-meta text-muted">
                  {slot.state === "error"
                    ? slot.message
                    : slot.state === "processing"
                      ? t("processing")
                      : t(`steps.${kind}.hint`)}
                </span>
                <label
                  htmlFor={inputId}
                  className={cn(
                    "inline-flex min-h-11 w-fit cursor-pointer items-center gap-2 text-meta font-semibold text-ink underline decoration-line underline-offset-4",
                    "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink",
                    busy && "pointer-events-none opacity-60",
                  )}
                >
                  {slot.state === "ready" ? (
                    <>
                      <CircleCheck aria-hidden="true" className="size-4" />
                      {t("replace")}
                    </>
                  ) : (
                    t("choose")
                  )}
                  <input
                    id={inputId}
                    type="file"
                    accept="image/*"
                    capture={kind === "selfie" ? "user" : "environment"}
                    aria-describedby={hintId}
                    disabled={busy || slot.state === "processing"}
                    className="sr-only"
                    data-testid={inputId}
                    onChange={(event) => {
                      void choose(kind, event.target.files?.[0]);
                      event.target.value = "";
                    }}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="flex items-start gap-2 text-meta text-muted">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t("privacy")}
      </p>

      {error ? (
        <p role="alert" className="text-sm font-medium text-accent-text">
          {error}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">
        {phase === "uploading" ? t("uploading", { done: progress, total: 3 }) : ""}
      </p>

      <Button type="submit" size="lg" fullWidth loading={busy} disabled={!allReady && !busy}>
        {phase === "uploading" ? t("uploading", { done: progress, total: 3 }) : t("submit")}
      </Button>
    </form>
  );
}
