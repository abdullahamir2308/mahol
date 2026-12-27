"use client";

import { useEffect, useRef } from "react";

/**
 * Google's own "Continue with Google" button (Google Identity Services). The script is loaded here and nowhere
 * else. Google hands the page a signed proof; Supabase turns it into a session (`signInWithIdToken`), from the
 * browser, because our limit per connection counts the address Supabase sees.
 *
 * One-time value against replay: Google gets the SHA-256 of a random value and signs it into the proof;
 * Supabase gets the value itself and compares. Each proof has its own.
 */
export const GOOGLE_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

interface CredentialResponse {
  credential?: string;
}

interface GoogleIdApi {
  initialize(options: {
    client_id: string;
    callback: (response: CredentialResponse) => void;
    nonce: string;
    ux_mode: "popup";
    auto_select: false;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: "standard";
      theme: "outline";
      size: "large";
      shape: "pill";
      text: "continue_with";
      logo_alignment: "center";
      width: number;
      locale: string;
    },
  ): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdApi } };
  }
}

let loading: Promise<GoogleIdApi> | undefined;

/** Loads Google's script once per page; a failed load (offline) is retried on the next call. */
function loadGoogle(): Promise<GoogleIdApi> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GOOGLE_SCRIPT_SRC;
    script.async = true;
    const failed = () => {
      loading = undefined;
      script.remove();
      reject(new Error("google_load_failed"));
    };
    script.onload = () => {
      const api = window.google?.accounts?.id;
      if (api) resolve(api);
      else failed();
    };
    script.onerror = failed;
    document.head.appendChild(script);
  });
  return loading;
}

/** A random value, and the SHA-256 of it in hex, which is what Supabase compares with the proof. */
export async function createNonce(): Promise<{ raw: string; hashed: string }> {
  const hex = (bytes: Uint8Array) =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const raw = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: hex(new Uint8Array(digest)) };
}

export function GoogleButton({
  clientId,
  locale,
  label,
  attempt,
  busy,
  onCredential,
  onUnavailable,
}: {
  clientId: string;
  locale: string;
  /** Accessible name of the area; the button inside is Google's, in the page's language. */
  label: string;
  /** Change it to get a new one-time value (after each proof, whether it worked or not). */
  attempt: number;
  /** Another request is running: the button can't be used, so no finished Google sign-in gets lost. */
  busy: boolean;
  onCredential: (proof: { token: string; nonce: string }) => void;
  onUnavailable: () => void;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const handlers = useRef({ onCredential, onUnavailable });
  useEffect(() => {
    handlers.current = { onCredential, onUnavailable };
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadGoogle(), createNonce()])
      .then(([google, nonce]) => {
        const parent = container.current;
        if (cancelled || !parent) return;
        google.initialize({
          client_id: clientId,
          nonce: nonce.hashed,
          ux_mode: "popup",
          auto_select: false,
          callback: ({ credential }) => {
            if (!cancelled && credential) {
              handlers.current.onCredential({ token: credential, nonce: nonce.raw });
            }
          },
        });
        parent.replaceChildren();
        google.renderButton(parent, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          logo_alignment: "center",
          // Google draws 200 to 400 pixels.
          width: Math.min(400, Math.max(200, Math.floor(parent.clientWidth))),
          locale,
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onUnavailable();
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, locale, attempt]);

  return (
    <div
      ref={container}
      role="group"
      aria-label={label}
      data-testid="google-button"
      inert={busy}
      className="flex min-h-11 w-full items-center justify-center rounded-pill empty:border empty:border-line empty:bg-surface inert:opacity-50"
    />
  );
}
