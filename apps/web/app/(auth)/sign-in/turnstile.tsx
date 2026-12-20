"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile on S2 (W2.5). The Cloudflare script is not part of our bundle: it is injected
 * after the page is interactive (sign-in has a 170 KB first-load budget) and renders in
 * "interaction-only" mode, so most people never see it. Each OTP request spends one token; `consume`
 * asks the widget for a fresh one (resend needs it).
 */

export const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  appearance?: "always" | "execute" | "interaction-only";
  size?: "normal" | "flexible" | "compact";
  theme?: "light" | "dark" | "auto";
  language?: string;
  "refresh-expired"?: "auto" | "manual" | "never";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: (code?: string) => boolean | void;
  "timeout-callback"?: () => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string | undefined;
  reset(widgetId?: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | undefined;

/** Loads the Cloudflare script once per page; a failed load (offline) is retried on the next call. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile_missing"));
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error("turnstile_load_failed"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export interface TurnstileHandle {
  /** Ref for the element the widget renders into. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** The current token, waiting up to `timeoutMs` for one. null = no token (failed or timed out). */
  getToken(timeoutMs?: number): Promise<string | null>;
  /** Marks the token as spent and asks for a fresh one. */
  consume(): void;
  /** True once the widget reported an error (blocked, offline, challenge failed). */
  failed: boolean;
}

export function useTurnstile({
  siteKey,
  locale,
}: {
  /** null when the deployment has no real key: every request then fails the check. */
  siteKey: string | null;
  locale: string;
}): TurnstileHandle {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const waiters = useRef<((value: string | null) => void)[]>([]);
  const [failed, setFailed] = useState(false);

  const settle = useCallback((value: string | null) => {
    const pending = waiters.current;
    waiters.current = [];
    for (const resolve of pending) resolve(value);
  }, []);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstile()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        widgetId.current =
          api.render(containerRef.current, {
            sitekey: siteKey,
            action: "otp",
            appearance: "interaction-only",
            size: "flexible",
            theme: "light",
            language: locale,
            "refresh-expired": "auto",
            callback: (value) => {
              token.current = value;
              setFailed(false);
              settle(value);
            },
            "expired-callback": () => {
              token.current = null;
            },
            "timeout-callback": () => {
              token.current = null;
            },
            "error-callback": () => {
              token.current = null;
              setFailed(true);
              settle(null);
              return true; // handled: no uncaught error in the console
            },
          }) ?? null;
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        settle(null);
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
      token.current = null;
    };
  }, [siteKey, locale, settle]);

  const getToken = useCallback(
    (timeoutMs = 15_000) => {
      if (!siteKey) return Promise.resolve(null);
      if (token.current) return Promise.resolve(token.current);
      return new Promise<string | null>((resolve) => {
        const timer = window.setTimeout(() => {
          waiters.current = waiters.current.filter((w) => w !== done);
          resolve(null);
        }, timeoutMs);
        const done = (value: string | null) => {
          window.clearTimeout(timer);
          resolve(value);
        };
        waiters.current.push(done);
      });
    },
    [siteKey],
  );

  const consume = useCallback(() => {
    token.current = null;
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, []);

  return { containerRef, getToken, consume, failed };
}
