import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type * as OsModule from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The integration helper shares each seeded user's session between test files (see "Shared sessions" in
 * integration-support.ts). Without it, files that start together queue on the local Auth's one-code-per-
 * phone-every-few-seconds limit and run into the 10 s hook timeout. Here the Auth client is faked.
 */
const state = vi.hoisted(() => ({
  dir: "",
  otp: [] as ({ status: number; message: string } | null)[],
  verify: vi.fn(),
  sendCount: 0,
}));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof OsModule>()),
  tmpdir: () => state.dir,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (
    _url: string,
    _key: string,
    options?: { global?: { headers?: { Authorization?: string } } },
  ) =>
    options?.global?.headers
      ? { bearer: options.global.headers.Authorization }
      : {
          auth: {
            signInWithOtp: async () => {
              state.sendCount += 1;
              return { error: state.otp.shift() ?? null };
            },
            verifyOtp: state.verify,
          },
        },
}));

const URL_A = "http://127.0.0.1:54321";
const PHONE = "+923000000003"; // "admin"
const inOneHour = () => Math.floor(Date.now() / 1000) + 3600;
const session = (token: string, expiresAt = inOneHour()) => ({
  data: { session: { access_token: token, expires_at: expiresAt }, user: { id: "user-3" } },
  error: null,
});

/** The file name the helper uses for a Supabase URL and phone. */
const fileFor = (url: string, phone: string) =>
  join(
    state.dir,
    `mahol-integration-session-${createHash("sha1").update(`${url}#${phone}`).digest("hex").slice(0, 16)}.json`,
  );
const save = (url: string, phone: string, accessToken: string, expiresAt = inOneHour()) =>
  writeFileSync(fileFor(url, phone), JSON.stringify({ accessToken, userId: "user-3", expiresAt }));

beforeEach(async () => {
  // node:os is mocked for the helper, so ask the real module where the temp dir is.
  const { tmpdir } = await vi.importActual<typeof OsModule>("node:os");
  state.dir = mkdtempSync(join(tmpdir(), "mahol-it-support-"));
  state.otp = [];
  state.sendCount = 0;
  state.verify.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = URL_A;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable";
});

afterEach(() => {
  rmSync(state.dir, { recursive: true, force: true });
});

async function load() {
  return import("./integration-support");
}

describe("signInUser", () => {
  it("signs in once, shares the session, and the next call reuses it without asking for a code", async () => {
    state.verify.mockResolvedValue(session("token-1"));
    const { signInUser } = await load();

    const first = await signInUser("admin");
    expect(first).toMatchObject({ id: "user-3", client: { bearer: "Bearer token-1" } });
    expect(state.sendCount).toBe(1);
    expect(readdirSync(state.dir).filter((f) => f.endsWith(".json"))).toHaveLength(1);

    const second = await signInUser("admin");
    expect(second.client).toMatchObject({ bearer: "Bearer token-1" });
    expect(state.sendCount).toBe(1); // no second code request
    expect(state.verify).toHaveBeenCalledTimes(1);
  });

  it("takes the session another file is creating when the Auth says to wait, and asks for no code of its own", async () => {
    state.otp = [{ status: 429, message: "you can only request this after 4 seconds" }];
    const { signInUser } = await load();

    // The other file finishes its sign-in a moment later.
    setTimeout(() => save(URL_A, PHONE, "token-from-another-file"), 350);
    const user = await signInUser("admin");

    expect(user.client).toMatchObject({ bearer: "Bearer token-from-another-file" });
    expect(state.sendCount).toBe(1); // only the request that was refused
    expect(state.verify).not.toHaveBeenCalled();
  });

  it("asks again, and signs in itself, when no other file's session shows up", async () => {
    vi.useFakeTimers();
    try {
      state.otp = [{ status: 429, message: "wait" }];
      state.verify.mockResolvedValue(session("token-own"));
      const { signInUser } = await load();

      const pending = signInUser("admin");
      await vi.advanceTimersByTimeAsync(6_000);
      const user = await pending;

      expect(user.client).toMatchObject({ bearer: "Bearer token-own" });
      expect(state.sendCount).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a saved session that expires within five minutes", async () => {
    save(URL_A, PHONE, "about-to-expire", Math.floor(Date.now() / 1000) + 120);
    state.verify.mockResolvedValue(session("fresh"));
    const { signInUser } = await load();

    const user = await signInUser("admin");
    expect(user.client).toMatchObject({ bearer: "Bearer fresh" });
  });

  it("never uses a session saved for another Supabase stack", async () => {
    save("http://127.0.0.1:99999", PHONE, "other-stack");
    state.verify.mockResolvedValue(session("this-stack"));
    const { signInUser } = await load();

    const user = await signInUser("admin");
    expect(user.client).toMatchObject({ bearer: "Bearer this-stack" });
  });

  it("gives up with the Auth's error when it keeps saying wait", async () => {
    vi.useFakeTimers();
    try {
      state.otp = Array.from({ length: 6 }, () => ({ status: 429, message: "wait" }));
      const { signInUser } = await load();

      const pending = signInUser("admin");
      const settled = pending.then(
        () => null,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(40_000);
      expect(await settled).toMatchObject({ status: 429 });
    } finally {
      vi.useRealTimers();
    }
  });
});
