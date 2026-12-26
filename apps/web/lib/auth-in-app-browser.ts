/**
 * Whether a page was opened inside another app (a link tapped in Instagram, TikTok and so on). Google refuses
 * to sign people in there ("disallowed_useragent"), so the sign-in page offers the e-mail code instead.
 * A guess from the User-Agent: apps that open links in Chrome Custom Tabs or Safari's sheet look like the
 * normal browser, and Google works there. Pure and client-safe.
 */
const APPS =
  /\b(?:FBAN|FBAV|FB_IAB|FBIOS|Instagram|Barcelona|musical_ly|BytedanceWebview|TikTok|trill|Snapchat|WhatsApp|LinkedInApp|Pinterest|Twitter for|Line|MicroMessenger|GSA)\b/i;

export function isInAppBrowser(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  if (APPS.test(userAgent)) return true;
  // Android WebView says so itself.
  if (/Android/.test(userAgent)) return /;\s*wv\)/.test(userAgent);
  // iOS: every real browser names Safari; a bare web view doesn't. An installed web app doesn't either, but
  // Google's window doesn't work well there, so the same page is right for it.
  return /\b(?:iPhone|iPad|iPod)\b/.test(userAgent) && !/Safari\//.test(userAgent);
}
