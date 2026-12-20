"use client";

import { CHAT_BODY_MAX, chatLength } from "@mahol/core";
import { IconButton } from "@mahol/ui";
import { SendHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SendOutcome } from "../_lib/room-controller";

/** The counter appears when this few characters are left. */
const COUNTER_FROM = 200;
const MAX_HEIGHT_PX = 128;

export interface ComposerProps {
  onSend: (text: string) => SendOutcome;
}

/**
 * The message box: a growing textarea and a 44px send button at the end edge (thumb zone). On a phone
 * Enter adds a new line; with a mouse or keyboard Enter sends and Shift+Enter adds a line. Sending
 * never waits for the network: the message appears at once and the room delivers it.
 */
export function Composer({ onSend }: ComposerProps) {
  const t = useTranslations("chat.composer");
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<"too_long" | "queue_full" | null>(null);

  const length = chatLength(text);
  const left = CHAT_BODY_MAX - length;
  const blank = text.trim().length === 0;
  const tooLong = left < 0;

  function grow() {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (blank) return;
    const outcome = onSend(text);
    if (outcome.ok) {
      setText("");
      setProblem(null);
      // Clear the field and its height now; keep the cursor in it so the keyboard stays open.
      if (field.current) {
        field.current.style.height = "auto";
        field.current.focus();
      }
    } else if (outcome.reason === "too_long" || outcome.reason === "queue_full") {
      setProblem(outcome.reason);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    // Phones: Enter is a new line (the send button is right there). Desktop: Enter sends.
    if (window.matchMedia("(pointer: fine)").matches) {
      event.preventDefault();
      submit();
    }
  }

  const describedBy = [
    problem || tooLong ? `${id}-problem` : null,
    left <= COUNTER_FROM ? `${id}-count` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <form
      onSubmit={submit}
      className="border-t border-line bg-surface px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      {problem || tooLong ? (
        <p
          id={`${id}-problem`}
          role="alert"
          className="pb-2 text-meta font-medium text-accent-text"
        >
          {problem === "queue_full" ? t("queueFull") : t("tooLong", { max: CHAT_BODY_MAX })}
        </p>
      ) : null}
      <div className="mx-auto flex w-full max-w-xl items-end gap-2">
        <label htmlFor={id} className="sr-only">
          {t("label")}
        </label>
        <textarea
          ref={field}
          id={id}
          rows={1}
          dir="auto"
          value={text}
          enterKeyHint="send"
          autoComplete="off"
          placeholder={t("placeholder")}
          aria-describedby={describedBy || undefined}
          aria-invalid={tooLong || undefined}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
            grow();
          }}
          onKeyDown={onKeyDown}
          className="max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-input border border-muted bg-surface px-3 py-2.5 text-base text-ink placeholder:text-muted aria-invalid:border-2 aria-invalid:border-accent-text"
        />
        <IconButton
          type="submit"
          variant="primary"
          label={t("send")}
          icon={<SendHorizontal className="size-5 rtl:-scale-x-100" />}
          disabled={blank || tooLong}
          // Keep focus in the field when the button is pressed, so the phone keyboard stays up.
          onPointerDown={(event) => event.preventDefault()}
        />
      </div>
      {left <= COUNTER_FROM ? (
        <p
          id={`${id}-count`}
          aria-live="polite"
          className={`num pt-1 text-caption ${tooLong ? "font-semibold text-accent-text" : "text-muted"}`}
        >
          {t("counter", { count: Math.max(left, 0) })}
        </p>
      ) : null}
    </form>
  );
}
