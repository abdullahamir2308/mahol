import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../../../../supabase/functions/_scripts/send-test-push.mjs";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/SECRET-DEVICE-TOKEN";
const VAPID_ENV = {
  VAPID_SUBJECT: "mailto:ops@example.test",
  VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
};

describe("send-test-push", () => {
  let dir = "";
  let stdout = "";
  let stderr = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mahol-testpush-"));
    stdout = "";
    stderr = "";
    vi.spyOn(console, "log").mockImplementation(
      (...args) => void (stdout += `${args.join(" ")}\n`),
    );
    vi.spyOn(console, "error").mockImplementation(
      (...args) => void (stderr += `${args.join(" ")}\n`),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const subscriptionFile = (
    value: unknown = { endpoint: ENDPOINT, keys: { p256dh: "P", auth: "A" } },
  ) => {
    const file = join(dir, "sub.json");
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  };

  it("sends a high-urgency test message with the VAPID keys from the environment", async () => {
    const send = vi.fn(async () => ({ kind: "ok" as const, status: 201 }));
    const code = await main(
      ["--subscription", subscriptionFile(), "--title", "Hi", "--body", "There", "--url", "/p/123"],
      VAPID_ENV,
      { send },
    );
    expect(code).toBe(0);
    const [target, payload, vapid, options] = send.mock.calls[0] as unknown as [
      { endpoint: string; p256dh: string; auth: string },
      string,
      Record<string, string>,
      Record<string, unknown>,
    ];
    expect(target).toEqual({ endpoint: ENDPOINT, p256dh: "P", auth: "A" });
    expect(JSON.parse(payload)).toMatchObject({
      v: 1,
      title: "Hi",
      body: "There",
      url: "/p/123",
      tag: "test",
    });
    expect(vapid).toEqual({
      subject: "mailto:ops@example.test",
      publicKey: "pub",
      privateKey: "priv",
    });
    expect(options).toEqual({ ttl: 300, urgency: "high" });
  });

  it("prints the push service host and status, never the endpoint", async () => {
    const send = async () => ({ kind: "gone" as const, status: 410, reason: "http_410" });
    const code = await main(["--subscription", subscriptionFile()], VAPID_ENV, { send });
    expect(code).toBe(1);
    expect(stdout).toContain("GONE from fcm.googleapis.com (HTTP 410)");
    expect(stdout).toContain("enable notifications again");
    expect(stdout + stderr).not.toContain("SECRET-DEVICE-TOKEN");
  });

  it("explains a VAPID mismatch when the push service refuses the credentials (401 or 403)", async () => {
    for (const status of [401, 403] as const) {
      stdout = "";
      const send = async () => ({ kind: "retry" as const, status, reason: `http_${status}` });
      expect(await main(["--subscription", subscriptionFile()], VAPID_ENV, { send })).toBe(1);
      expect(stdout).toContain(`RETRY from fcm.googleapis.com (HTTP ${status})`);
      expect(stdout).toContain("VAPID_PUBLIC_KEY is the key this device subscribed with");
    }
  });

  it("says when the request itself was refused, and when the service is down", async () => {
    const refused = async () => ({ kind: "rejected" as const, status: 400, reason: "http_400" });
    expect(await main(["--subscription", subscriptionFile()], VAPID_ENV, { send: refused })).toBe(
      1,
    );
    expect(stdout).toContain("refused the request itself");
    expect(stdout).not.toContain("VAPID_PUBLIC_KEY is the key");

    stdout = "";
    const down = async () => ({ kind: "retry" as const, status: 503, reason: "http_503" });
    expect(await main(["--subscription", subscriptionFile()], VAPID_ENV, { send: down })).toBe(1);
    expect(stdout).toContain("unavailable or throttling");
  });

  it("refuses to post to a host that is not a push service", async () => {
    const send = vi.fn();
    const file = subscriptionFile({
      endpoint: "https://internal.example/hook",
      keys: { p256dh: "P", auth: "A" },
    });
    expect(await main(["--subscription", file], VAPID_ENV, { send })).toBe(2);
    expect(send).not.toHaveBeenCalled();
    expect(stderr).toContain("not a known push service");
  });

  it("explains missing input instead of throwing", async () => {
    const send = vi.fn();
    expect(await main([], VAPID_ENV, { send })).toBe(2);
    expect(await main(["--subscription", subscriptionFile()], {}, { send })).toBe(2);
    expect(await main(["--subscription", join(dir, "missing.json")], VAPID_ENV, { send })).toBe(2);
    expect(await main(["--subscription", subscriptionFile("not json")], VAPID_ENV, { send })).toBe(
      2,
    );
    expect(
      await main(["--subscription", subscriptionFile({ endpoint: ENDPOINT })], VAPID_ENV, { send }),
    ).toBe(2);
    expect(
      await main(
        ["--subscription", subscriptionFile(), "--url", "https://evil.example"],
        VAPID_ENV,
        { send },
      ),
    ).toBe(2);
    expect(send).not.toHaveBeenCalled();
  });
});
