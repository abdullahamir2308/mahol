import type { MaholClient } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import { loadChatPage, type ChatLoadProfile } from "./load";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOST = "hhhhhhhh-hhhh-4hhh-8hhh-hhhhhhhhhhhh".replace(/h/g, "c");
const SARA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = Date.parse("2026-12-20T10:00:00Z");

const profile: ChatLoadProfile = { first_name: "Ali", last_initial: "R", role: "user" };

const planRow = (over: Record<string, unknown> = {}) => ({
  id: PLAN,
  title: "Saturday futsal",
  status: "published",
  starts_at: "2026-12-22T14:00:00Z",
  ends_at: "2026-12-22T17:00:00Z",
  host_id: HOST,
  ...over,
});

const messageRow = (n: number, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  plan_id: PLAN,
  sender_id: SARA,
  kind: "user",
  body: `m${n}`,
  metadata: {},
  hidden_at: null,
  created_at: `2026-12-20T09:0${n}:00+00:00`,
  ...over,
});

interface World {
  plan: ReturnType<typeof planRow> | null;
  membership: { status: string } | null;
  messages: ReturnType<typeof messageRow>[];
  profiles?: Array<{ id: string; first_name: string | null; last_initial: string | null }>;
}

function fakeClient(world: World) {
  const touched: string[] = [];
  const from = (table: string) => {
    touched.push(table);
    const answer = () => {
      if (table === "plans") return { data: world.plan, error: null };
      if (table === "plan_members") return { data: world.membership, error: null };
      return { data: world.messages, error: null };
    };
    const builder: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "order", "limit", "or"]) builder[m] = () => builder;
    builder.maybeSingle = () => Promise.resolve(answer());
    builder.then = (resolve: (v: unknown) => unknown) => resolve(answer());
    return builder;
  };
  const rpc = vi.fn(async () => ({ data: world.profiles ?? [], error: null }));
  return { client: { from, rpc } as unknown as MaholClient, touched, rpc };
}

const load = (world: World, who: { id: string; profile: ChatLoadProfile } = { id: ME, profile }) =>
  loadChatPage(fakeClient(world).client, who, PLAN, NOW);

describe("loadChatPage", () => {
  it("is unavailable when RLS hides the plan (women-only for a man, a draft, a missing id)", async () => {
    await expect(load({ plan: null, membership: null, messages: [] })).resolves.toEqual({
      kind: "unavailable",
    });
    await expect(
      load(
        { plan: planRow({ status: "draft" }), membership: null, messages: [] },
        { id: HOST, profile },
      ),
    ).resolves.toEqual({ kind: "unavailable" });
  });

  it("gives non-members nothing but the reason, and never reads a message", async () => {
    for (const [membership, reason] of [
      [null, "not_joined"],
      [{ status: "requested" }, "pending"],
      [{ status: "waitlisted" }, "waitlisted"],
      [{ status: "declined" }, "not_joined"],
    ] as const) {
      const { client, touched } = fakeClient({
        plan: planRow(),
        membership,
        messages: [messageRow(1)],
      });
      await expect(loadChatPage(client, { id: ME, profile }, PLAN, NOW)).resolves.toEqual({
        kind: "blocked",
        reason,
      });
      expect(touched).not.toContain("messages");
    }
  });

  it("says a chat is closed 14 days after the plan ended, without reading messages", async () => {
    const { client, touched } = fakeClient({
      plan: planRow(),
      membership: { status: "approved" },
      messages: [messageRow(1)],
    });
    const later = Date.parse("2027-01-06T00:00:00Z");
    await expect(loadChatPage(client, { id: ME, profile }, PLAN, later)).resolves.toEqual({
      kind: "closed",
      closedAt: "2027-01-05T17:00:00.000Z",
    });
    expect(touched).not.toContain("messages");
  });

  it("loads the newest page, names and the viewer for an approved member", async () => {
    const data = await load({
      plan: planRow(),
      membership: { status: "approved" },
      messages: [messageRow(2), messageRow(1)],
      profiles: [{ id: SARA, first_name: "Sara", last_initial: "K" }],
    });
    expect(data).toMatchObject({
      kind: "chat",
      plan: { id: PLAN, title: "Saturday futsal", status: "published" },
      viewer: { id: ME, name: "Ali R.", isModerator: false },
      readOnly: null,
      hasMore: false,
      names: { [SARA]: "Sara K." },
    });
    if (data.kind === "chat") expect(data.messages.map((m) => m.body)).toEqual(["m1", "m2"]);
  });

  it("lets the host in without a membership row, and marks moderators and admins", async () => {
    const host = await load(
      { plan: planRow(), membership: null, messages: [] },
      { id: HOST, profile },
    );
    expect(host.kind).toBe("chat");
    for (const role of ["moderator", "admin"]) {
      const data = await load(
        { plan: planRow(), membership: { status: "approved" }, messages: [] },
        { id: ME, profile: { ...profile, role } },
      );
      expect(data).toMatchObject({ kind: "chat", viewer: { isModerator: true } });
    }
  });

  it("is read-only for a cancelled plan", async () => {
    const data = await load({
      plan: planRow({ status: "cancelled" }),
      membership: { status: "approved" },
      messages: [messageRow(1)],
    });
    expect(data).toMatchObject({ kind: "chat", readOnly: "cancelled" });
  });

  it("looks up each person once, never the viewer, and skips the call when nobody wrote", async () => {
    const world: World = {
      plan: planRow(),
      membership: { status: "approved" },
      messages: [messageRow(2), messageRow(1, { sender_id: ME })],
    };
    const first = fakeClient(world);
    await loadChatPage(first.client, { id: ME, profile }, PLAN, NOW);
    expect(first.rpc).toHaveBeenCalledWith("get_public_profiles", { p_ids: [SARA] });
    const empty = fakeClient({ ...world, messages: [] });
    await loadChatPage(empty.client, { id: ME, profile }, PLAN, NOW);
    expect(empty.rpc).not.toHaveBeenCalled();
  });
});
