// This repository is public, and so are its logs and artifacts. No network: files and made-up reports only.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { scrubReport } from "../../e2e/scripts/scrub-reports.mjs";

describe("workflows", () => {
  it("never take a Supabase key from a variable, because GitHub prints those", () => {
    const dir = new URL("../../.github/workflows/", import.meta.url);
    for (const file of readdirSync(dir)) {
      const text = readFileSync(new URL(file, dir), "utf8");
      assert.doesNotMatch(text, /vars\.\w*(PUBLISHABLE|ANON)_KEY/, file);
    }
  });
});

describe("Lighthouse reports", () => {
  const headers = {
    Cookie: 'sb-x-auth-token=base64-abc; q="}"',
    "x-vercel-protection-bypass": "bypass-value",
  };
  const report = {
    configSettings: { extraHeaders: headers, throttling: { rttMs: 150 } },
    url: "wss://x?apikey=key-value",
  };

  it("keep neither the headers nor a value that stands elsewhere, and stay readable", () => {
    for (const json of [JSON.stringify(report), JSON.stringify(report, null, 2)]) {
      const clean = scrubReport(json, ["bypass-value", undefined, "key-value"]);
      assert.deepEqual(JSON.parse(clean), {
        configSettings: { extraHeaders: {}, throttling: { rttMs: 150 } },
        url: "wss://x?apikey=[redacted]",
      });
    }
  });

  it("are cleaned in the copy inside the HTML too", () => {
    const html = scrubReport(
      `<script>window.__LIGHTHOUSE_JSON__ = ${JSON.stringify(report)};</script>`,
    );
    assert.doesNotMatch(html, /base64-abc|bypass-value/);
    assert.match(html, /"extraHeaders":\{\},"throttling"/);
  });
});
