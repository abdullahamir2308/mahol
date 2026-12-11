import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const PKG_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const LADLE_DIR = join(PKG_ROOT, "dist", "ladle");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

/** Serves the static `ladle build` output on a free port. Returns { url, close }. */
export async function serveLadle() {
  if (!existsSync(join(LADLE_DIR, "index.html"))) {
    throw new Error(
      `No Ladle build at ${LADLE_DIR}. Run "pnpm --filter @mahol/ui stories:build" first.`,
    );
  }
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/")).replace(
      /^([/\\])+/,
      "",
    );
    let file = join(LADLE_DIR, path);
    if (!file.startsWith(LADLE_DIR)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(LADLE_DIR, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Launches Chromium; set PW_CHANNEL=msedge or chrome to use an installed browser instead of the bundled one. */
export async function launch() {
  const channel = process.env.PW_CHANNEL || undefined;
  return chromium.launch({ channel });
}

/** Opens a story in Ladle's chrome-less preview mode and waits until it, and the web fonts, are ready. */
export async function openStory(page, baseUrl, id) {
  await page.goto(`${baseUrl}/?story=${id}&mode=preview`, { waitUntil: "load" });
  await page.waitForSelector("[data-story-frame], [role='dialog'], [role='region']", {
    timeout: 15000,
  });
  // Fonts: wait for the fontsource faces actually used on the page to finish loading.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(250); // let enter animations settle (they are 150-220ms)
}

export const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
