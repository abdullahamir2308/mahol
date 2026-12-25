import { describe, expect, it } from "vitest";
import type { MaholClient } from "@mahol/db";
import {
  GATE_HINT_SECONDS,
  gateCookieOptions,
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

  it("only counts for the user it names", () => {
    expect(gateHintIsFor(USER, USER)).toBe(true);
    expect(gateHintIsFor("someone-else", USER)).toBe(false);
    expect(gateHintIsFor("", USER)).toBe(false);
    expect(gateHintIsFor(undefined, USER)).toBe(false);
  });
});

describe("readAccountGate", () => {
  it("reads the route from the database's answer", async () => {
    const ok = { status: "active", legal_version: "v1", legal_accepted: true };
    expect(await readAccountGate(client({ data: ok }))).toEqual({
      route: "ok",
      status: "active",
      legalAccepted: true,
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
