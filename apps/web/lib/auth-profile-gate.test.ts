import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MaholClient } from "@mahol/db";
import {
  GATE_HINT_SECONDS,
  gateCookieOptions,
  gateHint,
  gateHintIsFor,
  readAccountGate,
} from "./auth-profile-gate";

const USER = "00000000-0000-4000-8000-000000000001";

const client = (answer: { data?: unknown; error?: { message: string } | null } | Error) =>
  ({
    rpc: async (name: string) => {
      expect(name).toBe("get_my_account_status");
      if (answer instanceof Error) throw answer;
      return { data: answer.data ?? null, error: answer.error ?? null };
    },
  }) as unknown as MaholClient;

beforeEach(() => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only-server-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate hint", () => {
  it("lives two minutes: that is the staleness bound of a ban, a suspension or a new terms version", () => {
    expect(GATE_HINT_SECONDS).toBe(120);
    expect(gateCookieOptions()).toMatchObject({
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 120,
    });
  });

  const NOW = 1_800_000_000_000;

  it("counts for the user it names until it expires", () => {
    const hint = gateHint(USER, "draft-1", NOW)!;
    expect(gateHintIsFor(hint, USER, NOW)).toBe(true);
    expect(gateHintIsFor(hint, USER, NOW + 119_000)).toBe(true);
    expect(gateHintIsFor(hint, USER, NOW + 120_000)).toBe(false);
  });

  it("is refused for another user", () => {
    expect(gateHintIsFor(gateHint(USER, "draft-1", NOW)!, "someone-else", NOW)).toBe(false);
  });

  it("is refused when forged: the bare user id, a stretched expiry, another version or key", () => {
    const [expires, version, signature] = gateHint(USER, "draft-1", NOW)!.split("~");
    for (const forged of [
      USER,
      "",
      `${Number(expires) + 60_000}~${version}~${signature}`,
      `${expires}~draft-2~${signature}`,
      `${expires}~${version}~AAAA`,
      `${expires}~${version}~${signature}~more`,
    ]) {
      expect(gateHintIsFor(forged, USER, NOW), forged).toBe(false);
    }
    const hint = gateHint(USER, "draft-1", NOW)!;
    vi.stubEnv("SUPABASE_SECRET_KEY", "a-different-key");
    expect(gateHintIsFor(hint, USER, NOW)).toBe(false);
  });

  it("is neither made nor believed without the server key", () => {
    const hint = gateHint(USER, "draft-1", NOW)!;
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(gateHint(USER, "draft-1", NOW)).toBeNull();
    expect(gateHintIsFor(hint, USER, NOW)).toBe(false);
  });
});

describe("readAccountGate", () => {
  it("reads the route from the database's answer", async () => {
    const ok = { status: "active", legal_version: "v1", legal_accepted: true };
    expect(await readAccountGate(client({ data: ok }))).toEqual({
      route: "ok",
      status: "active",
      legalAccepted: true,
      legalVersion: "v1",
    });
    expect((await readAccountGate(client({ data: { ...ok, legal_accepted: false } })))?.route).toBe(
      "consent",
    );
    expect((await readAccountGate(client({ data: { ...ok, status: "banned" } })))?.route).toBe(
      "account-status",
    );
    expect((await readAccountGate(client({ data: { ...ok, status: "deleted" } })))?.route).toBe(
      "account-deleted",
    );
  });

  it("answers null when the database can't be read, so each caller picks fail-open or fail-closed", async () => {
    expect(await readAccountGate(client({ error: { message: "timeout" } }))).toBeNull();
    expect(await readAccountGate(client(new Error("network")))).toBeNull();
    expect(await readAccountGate(client({ data: { nonsense: true } }))).toBeNull();
  });
});
