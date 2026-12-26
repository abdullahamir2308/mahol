/**
 * Renders one notification for one locale: title, body and the in-app URL the click opens.
 * Copy comes from the `notify` namespace of the i18n catalogs (snapshot in messages.generated.ts).
 *
 * Payload keys read (all optional; a missing one falls back to a neutral word so a push is never blank):
 *   plan_id, plan_title   crew_id, crew_name   actor_id, actor_name
 * Moderation notices (Phase 2.5) carry at most plan_id and plan_title: never a reporter or a note.
 * Free text from users (plan titles, names) is cleaned, shortened and wrapped in Unicode isolates so
 * an Urdu name cannot reorder an English sentence or the reverse. Message text is never included.
 */
import { NOTIFY_MESSAGES } from "./messages.generated.ts";
import type { NotificationType } from "./prefs.ts";
import type { Locale } from "./types.ts";

export interface RenderedNotification {
  title: string;
  body: string;
  /** Same-origin path, always starts with a single "/". */
  url: string;
  /** Notifications with the same tag replace each other on the device. */
  tag: string;
  lang: Locale;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FSI = "\u2068";
const PDI = "\u2069";
const MAX_VALUE_CHARS = 60;
const MAX_TITLE_CHARS = 100;
const MAX_BODY_CHARS = 220;

/**
 * The brand in each language, for `{brand}` in the catalog. The function can't read the `brand`
 * namespace (the snapshot holds `notify` only) and the catalogs may not repeat the name, so it lives
 * here; a unit test compares it with `brand.name` in packages/i18n/messages.
 */
export const BRAND_NAME: Record<Locale, string> = { en: "Mahol", ur: "ماحول" };

export function normaliseLocale(locale: string | null | undefined): Locale {
  return locale === "ur" ? "ur" : "en";
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** Strips control and bidi-control characters, collapses whitespace and shortens. Empty string if nothing is left. */
export function cleanUserText(value: unknown, max = MAX_VALUE_CHARS): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    // C0/C1 controls, zero-width and bidi controls (LRM/RLM, embeddings, overrides, isolates), BOM.
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return truncate(cleaned, max);
}

function isolate(text: string): string {
  return `${FSI}${text}${PDI}`;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

/** Where a click goes. Built from validated ids only: a payload can never choose an arbitrary URL. */
export function notificationUrl(
  type: NotificationType,
  payload: Record<string, unknown> | null,
): string {
  const planId = uuid(payload?.plan_id);
  const actorId = uuid(payload?.actor_id);
  const crewId = uuid(payload?.crew_id);
  switch (type) {
    case "request_received":
      return planId ? `/plans/${planId}/requests` : "/notifications";
    case "chat_message":
      return planId ? `/p/${planId}/chat` : "/notifications";
    case "rate_plan":
      return planId ? `/plans/${planId}/after` : "/notifications";
    case "new_follower":
      return actorId ? `/u/${actorId}` : "/notifications";
    case "verification_decided":
      return "/verify";
    // A crew plan going live carries both ids: the plan is what the person acts on.
    case "crew_invite":
      return planId ? `/p/${planId}` : crewId ? `/crews/${crewId}` : "/notifications";
    case "report_actioned":
      return "/notifications";
    case "plan_created_on_behalf":
      return planId ? `/p/${planId}` : "/notifications";
    // The guidelines a warning points to; a hidden message was in this plan's chat.
    case "moderation_warning":
      return "/guidelines";
    case "moderation_message_hidden":
      return planId ? `/p/${planId}/chat` : "/notifications";
    // The plan is gone for everyone: its page would only say "not found". My plans is the useful place.
    case "moderation_plan_hidden":
    case "plan_removed":
      return "/plans";
    default:
      return planId ? `/p/${planId}` : "/notifications";
  }
}

export function notificationTag(
  type: NotificationType,
  notificationId: string,
  payload: Record<string, unknown> | null,
): string {
  // Chat is one rolling notification per plan; everything else is its own.
  const planId = uuid(payload?.plan_id);
  return type === "chat_message" && planId ? `chat:${planId}` : `${type}:${notificationId}`;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** Returns null when the catalog has no template for this type (the function is older than the database). */
export function renderNotification(input: {
  id: string;
  type: NotificationType;
  payload: Record<string, unknown> | null;
  locale: string | null | undefined;
}): RenderedNotification | null {
  const lang = normaliseLocale(input.locale);
  const catalog = NOTIFY_MESSAGES[lang];
  const template = catalog[input.type];
  if (!template?.title || !template.body) return null;
  const fallback = catalog.fallback ?? {};
  const payload = input.payload;

  const values: Record<string, string> = {
    plan: isolate(cleanUserText(payload?.plan_title) || fallback.plan || ""),
    actor: isolate(cleanUserText(payload?.actor_name) || fallback.actor || ""),
    crew: isolate(cleanUserText(payload?.crew_name) || fallback.crew || ""),
    brand: BRAND_NAME[lang],
  };

  return {
    title: truncate(fill(template.title, values), MAX_TITLE_CHARS),
    body: truncate(fill(template.body, values), MAX_BODY_CHARS),
    url: notificationUrl(input.type, payload),
    tag: notificationTag(input.type, input.id, payload),
    lang,
  };
}
