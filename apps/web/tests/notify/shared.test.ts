import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
} from "../../../../supabase/functions/_shared/encoding.ts";
import {
  createLogger,
  describeError,
  scrubText,
} from "../../../../supabase/functions/_shared/log.ts";
import { timingSafeEqual } from "../../../../supabase/functions/_shared/timing-safe.ts";
import {
  generateVapidKeys,
  main,
  upsertEnv,
} from "../../../../supabase/functions/_scripts/vapid-generate.mjs";

describe("encoding", () => {
  it("round-trips bytes as unpadded base64url", () => {
    const bytes = new Uint8Array([0, 251, 255, 62, 63, 1, 2]);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect([...base64UrlDecode(encoded)]).toEqual([...bytes]);
  });

  it("decodes the standard alphabet and padding too, and refuses anything else", () => {
    expect([...base64UrlDecode("+/8=")]).toEqual([...base64UrlDecode("-_8")]);
    expect(() => base64UrlDecode("not base64!")).toThrow("invalid base64url");
    expect(() => base64UrlDecode("a b")).toThrow();
  });

  it("concatenates", () => {
    expect([...concatBytes(new Uint8Array([1]), new Uint8Array([2, 3]), new Uint8Array())]).toEqual(
      [1, 2, 3],
    );
  });
});

describe("timingSafeEqual", () => {
  it("is true only for identical secrets", async () => {
    expect(await timingSafeEqual("abc", "abc")).toBe(true);
    expect(await timingSafeEqual("abc", "abd")).toBe(false);
    expect(await timingSafeEqual("abc", "abcd")).toBe(false);
    expect(await timingSafeEqual("", "abc")).toBe(false);
    expect(await timingSafeEqual("", "")).toBe(true);
  });
});

describe("logger", () => {
  const fixed = () => new Date("2027-03-10T07:00:00.000Z");

  it("writes one JSON object per line with level, msg, ts, service and the fields", () => {
    const lines: string[] = [];
    const log = createLogger("notify", (line) => lines.push(line), fixed);
    log.info("notify.sent", {
      type: "chat_message",
      latency_ms: 42,
      final: false,
      skipped: null,
      nope: undefined,
    });
    log.warn("notify.failed", { attempt: 2 });
    log.error("notify.error");
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      {
        level: "info",
        msg: "notify.sent",
        ts: "2027-03-10T07:00:00.000Z",
        service: "notify",
        type: "chat_message",
        latency_ms: 42,
        final: false,
        skipped: null,
      },
      {
        level: "warn",
        msg: "notify.failed",
        ts: "2027-03-10T07:00:00.000Z",
        service: "notify",
        attempt: 2,
      },
      { level: "error", msg: "notify.error", ts: "2027-03-10T07:00:00.000Z", service: "notify" },
    ]);
    expect(lines.every((line) => !line.includes("\n"))).toBe(true);
  });

  it("scrubs URLs (a push endpoint is a bearer secret) and shortens long text", () => {
    expect(scrubText("POST https://fcm.googleapis.com/fcm/send/SECRET failed")).toBe(
      "POST <url> failed",
    );
    expect(scrubText("x".repeat(1000)).length).toBeLessThan(310);
    const lines: string[] = [];
    createLogger("notify", (line) => lines.push(line), fixed).error("notify.error", {
      error: "TypeError: fetch failed https://updates.push.services.mozilla.com/wpush/v2/SECRET",
    });
    expect(lines[0]).not.toContain("SECRET");
  });

  it("describes errors without their stack", () => {
    expect(describeError(new TypeError("boom https://x.test/a"))).toBe("TypeError: boom <url>");
    expect(describeError("plain")).toBe("plain");
  });
});

describe("vapid:generate", () => {
  it("makes a P-256 pair of the sizes browsers and push services expect", async () => {
    const { publicKey, privateKey } = await generateVapidKeys();
    expect(base64UrlDecode(publicKey)).toHaveLength(65);
    expect(base64UrlDecode(publicKey)[0]).toBe(4);
    expect(base64UrlDecode(privateKey)).toHaveLength(32);
    expect((await generateVapidKeys()).privateKey).not.toBe(privateKey);
  });

  it("upsertEnv sets or appends only the named keys", () => {
    expect(upsertEnv("", { A: "1" })).toBe("A=1\n");
    expect(upsertEnv("# note\nA=old\nB=2\n", { A: "1", C: "3" })).toBe("# note\nA=1\nB=2\nC=3\n");
    expect(upsertEnv("A=old\r\nB=2\r\n", { A: "1" })).toBe("A=1\nB=2\n");
  });

  describe("command line", () => {
    let dir = "";
    let stdout = "";
    let stderr = "";
    const originalInit = process.env.INIT_CWD;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "mahol-vapid-"));
      stdout = "";
      stderr = "";
      vi.spyOn(process.stdout, "write").mockImplementation(
        (chunk) => ((stdout += String(chunk)), true),
      );
      vi.spyOn(process.stderr, "write").mockImplementation(
        (chunk) => ((stderr += String(chunk)), true),
      );
      vi.spyOn(console, "error").mockImplementation((...args) => void (stderr += args.join(" ")));
      process.env.INIT_CWD = dir;
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      if (originalInit === undefined) delete process.env.INIT_CWD;
      else process.env.INIT_CWD = originalInit;
    });

    const gitRepoIgnoring = (pattern: string) => {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, ".gitignore"), `${pattern}\n`);
    };

    it("prints both keys for a person to paste, with a warning on stderr", async () => {
      expect(await main(["--"])).toBe(0);
      const lines = Object.fromEntries(
        stdout
          .trim()
          .split("\n")
          .map((l) => l.split("=") as [string, string]),
      );
      expect(Object.keys(lines)).toEqual([
        "VAPID_PUBLIC_KEY",
        "VAPID_PRIVATE_KEY",
        "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
      ]);
      expect(lines.NEXT_PUBLIC_VAPID_PUBLIC_KEY).toBe(lines.VAPID_PUBLIC_KEY);
      expect(stderr).toMatch(/private key must stay secret/);
    });

    it("with --out, writes a gitignored file and never prints the private key", async () => {
      gitRepoIgnoring(".env");
      writeFileSync(join(dir, ".env"), "NOTIFY_SECRET=keep-me\n");
      expect(await main(["--out", ".env"])).toBe(0);
      const written = readFileSync(join(dir, ".env"), "utf8");
      const privateKey = /^VAPID_PRIVATE_KEY=(.+)$/m.exec(written)?.[1] as string;
      const publicKey = /^VAPID_PUBLIC_KEY=(.+)$/m.exec(written)?.[1] as string;
      expect(written).toContain("NOTIFY_SECRET=keep-me");
      expect(base64UrlDecode(privateKey)).toHaveLength(32);
      expect(stdout).toContain(publicKey);
      expect(stdout).not.toContain(privateKey);
      expect(stderr).not.toContain(privateKey);
    });

    it("refuses to write secrets to a path git does not ignore", async () => {
      gitRepoIgnoring(".env");
      expect(await main(["--out", "keys.txt"])).toBe(1);
      expect(existsSync(join(dir, "keys.txt"))).toBe(false);
      expect(stderr).toMatch(/git does not ignore it/);
    });

    it("refuses to replace an existing private key unless forced (existing subscriptions would break)", async () => {
      gitRepoIgnoring(".env");
      writeFileSync(join(dir, ".env"), "VAPID_PRIVATE_KEY=already-here\n");
      expect(await main(["--out", ".env"])).toBe(1);
      expect(readFileSync(join(dir, ".env"), "utf8")).toBe("VAPID_PRIVATE_KEY=already-here\n");
      expect(await main(["--out", ".env", "--force"])).toBe(0);
      expect(readFileSync(join(dir, ".env"), "utf8")).not.toContain("already-here");
    });

    it("needs a path after --out", async () => {
      expect(await main(["--out"])).toBe(2);
    });
  });
});
