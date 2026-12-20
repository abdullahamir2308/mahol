import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { blockUser, unblockUser } from "@mahol/db";
import {
  categoryIds,
  createTestCity,
  daysFromNow,
  insertPlan,
  INTEGRATION,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "../../_lib/integration-support";
import {
  fetchChatPage,
  hideChatMessage,
  reportChatMessage,
  sendChatMessage,
  type ChatCursor,
} from "./api";
import { loadChatPage } from "./load";

/**
 * The chat data layer against the real database: RLS (who may read and write), the keyset
 * pagination over rows that share a timestamp, idempotent resend, report and hide.
 * Needs the local stack and E2E_SUPABASE=1; skipped otherwise.
 */
describe.skipIf(!INTEGRATION)("plan chat data (local Supabase)", () => {
  let admin: TestUser;
  let maleHost: TestUser;
  let femaleHost: TestUser;
  let male: TestUser;
  let female: TestUser;
  let city: { id: string; slug: string };
  const planIds: string[] = [];
  const plans = { open: "", women: "", busy: "", old: "" };

  const join = async (user: TestUser, planId: string) => {
    const { error } = await user.client.rpc("join_plan", { p_plan_id: planId });
    if (error) throw error;
  };
  const userMessages = async (user: TestUser, planId: string) =>
    (await fetchChatPage(user.client, planId, { limit: 200 })).messages.filter(
      (m) => m.kind === "user",
    );

  beforeAll(async () => {
    [admin, maleHost, femaleHost, male, female] = await Promise.all([
      signInUser("admin"),
      signInUser("maleHost"),
      signInUser("femaleHost"),
      signInUser("male"),
      signInUser("female"),
    ]);
    city = await createTestCity(admin);
    const [category] = await categoryIds(admin.client);
    const base = { cityId: city.id, categoryId: category!.id, joinMode: "open" as const };
    plans.open = await insertPlan(maleHost, {
      ...base,
      title: unique("IT chat open"),
      startsAt: daysFromNow(3),
    });
    plans.busy = await insertPlan(maleHost, {
      ...base,
      title: unique("IT chat busy"),
      startsAt: daysFromNow(3, 1),
    });
    plans.old = await insertPlan(maleHost, {
      ...base,
      title: unique("IT chat old"),
      startsAt: daysFromNow(3, 2),
    });
    plans.women = await insertPlan(femaleHost, {
      ...base,
      title: unique("IT chat women"),
      startsAt: daysFromNow(3, 3),
      audience: "women_only",
    });
    planIds.push(...Object.values(plans));

    await Promise.all([
      join(male, plans.open),
      join(female, plans.open),
      join(male, plans.busy),
      join(female, plans.busy),
      join(male, plans.old),
      join(female, plans.women),
    ]);
  }, 120_000);

  afterAll(async () => {
    if (admin) await removePlansAndCity(admin, planIds, city?.id);
  });

  describe("pagination", () => {
    it("pages through rows that share one timestamp with no gap and no repeat", async () => {
      // One statement = one transaction = one created_at for every row: only the id can order them.
      const rows = Array.from({ length: 65 }, (_, i) => ({
        plan_id: plans.busy,
        body: `same-instant ${i}`,
      }));
      const { error } = await male.client.from("messages").insert(rows);
      expect(error).toBeNull();

      const seen: string[] = [];
      let before: ChatCursor | null = null;
      let pages = 0;
      for (;;) {
        const page = await fetchChatPage(female.client, plans.busy, { before, limit: 30 });
        pages++;
        seen.unshift(...page.messages.map((m) => m.id));
        if (!page.hasMore) break;
        const oldest = page.messages[0]!;
        before = { createdAt: oldest.createdAt, id: oldest.id };
        expect(pages).toBeLessThan(10);
      }
      // 65 chat messages plus the two join notices (system messages).
      expect(seen).toHaveLength(67);
      expect(new Set(seen).size).toBe(67);
    });

    it("returns the newest page oldest-first, with hasMore only when something older exists", async () => {
      const page = await fetchChatPage(female.client, plans.busy, { limit: 5 });
      expect(page.messages).toHaveLength(5);
      expect(page.hasMore).toBe(true);
      const times = page.messages.map((m) => m.createdAt);
      expect([...times].sort()).toEqual(times);
      const whole = await fetchChatPage(female.client, plans.open, { limit: 30 });
      expect(whole.hasMore).toBe(false);
    });
  });

  describe("sending", () => {
    it("delivers a message once, even when the same id is sent again", async () => {
      const id = randomUUID();
      const first = await sendChatMessage(male.client, {
        id,
        planId: plans.open,
        body: "bringing the ball",
      });
      const again = await sendChatMessage(male.client, {
        id,
        planId: plans.open,
        body: "bringing the ball",
      });
      expect(first).toEqual({ ok: true });
      expect(again).toEqual({ ok: true });
      const mine = (await userMessages(female, plans.open)).filter((m) => m.id === id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ body: "bringing the ball", senderId: male.id });
    });

    it("lets the server decide who sent it and when", async () => {
      const id = randomUUID();
      const { error } = await male.client.from("messages").insert({
        id,
        plan_id: plans.open,
        body: "forged",
        sender_id: female.id,
        created_at: "2001-01-01T00:00:00Z",
      } as never);
      // Either refused outright or forced to the real sender and time; never accepted as written.
      if (!error) {
        const stored = (await userMessages(male, plans.open)).find((m) => m.id === id);
        expect(stored?.senderId).toBe(male.id);
        expect(stored?.createdAt.startsWith("2001")).toBe(false);
      }
    });

    it("refuses people who are not in the plan", async () => {
      const outsider = await sendChatMessage(femaleHost.client, {
        id: randomUUID(),
        planId: plans.open,
        body: "let me in",
      });
      expect(outsider).toEqual({ ok: false, failure: "forbidden" });
      const empty = await sendChatMessage(male.client, {
        id: randomUUID(),
        planId: plans.open,
        body: "   ",
      });
      expect(empty).toEqual({ ok: false, failure: "invalid" });
    });
  });

  describe("who can read", () => {
    it("shows members and the host the chat, and nobody else", async () => {
      expect((await userMessages(male, plans.open)).length).toBeGreaterThan(0);
      expect((await userMessages(maleHost, plans.open)).length).toBeGreaterThan(0);
      expect((await fetchChatPage(femaleHost.client, plans.open)).messages).toEqual([]);
    });

    it("hides a women-only plan's chat from a man, and from the loader", async () => {
      const sent = await sendChatMessage(female.client, {
        id: randomUUID(),
        planId: plans.women,
        body: "women only",
      });
      expect(sent).toEqual({ ok: true });
      expect((await fetchChatPage(male.client, plans.women)).messages).toEqual([]);
      const profile = { first_name: "Ali", last_initial: "R", role: "user" };
      await expect(
        loadChatPage(male.client, { id: male.id, profile }, plans.women, Date.now()),
      ).resolves.toEqual({ kind: "unavailable" });
    });

    it("closes the chat 14 days after the plan ended", async () => {
      const long = daysFromNow(-20);
      const { error } = await admin.client
        .from("plans")
        .update({
          starts_at: long.toISOString(),
          ends_at: new Date(long.getTime() + 3 * 3_600_000).toISOString(),
        })
        .eq("id", plans.old);
      expect(error).toBeNull();
      expect((await fetchChatPage(male.client, plans.old)).messages).toEqual([]);
      const profile = { first_name: "Ali", last_initial: "R", role: "user" };
      const data = await loadChatPage(male.client, { id: male.id, profile }, plans.old, Date.now());
      expect(data.kind).toBe("closed");
    });
  });

  describe("blocking", () => {
    it("never shows a blocked person's messages, and shows them again after unblocking", async () => {
      const id = randomUUID();
      await sendChatMessage(female.client, {
        id,
        planId: plans.open,
        body: "from the blocked one",
      });
      expect((await userMessages(male, plans.open)).some((m) => m.id === id)).toBe(true);

      await blockUser(male.client, female.id);
      try {
        expect((await userMessages(male, plans.open)).some((m) => m.id === id)).toBe(false);
        // The block works both ways: she cannot read what he writes either.
        const back = randomUUID();
        await sendChatMessage(male.client, { id: back, planId: plans.open, body: "after block" });
        expect((await userMessages(female, plans.open)).some((m) => m.id === back)).toBe(false);
      } finally {
        await unblockUser(male.client, female.id);
      }
      expect((await userMessages(male, plans.open)).some((m) => m.id === id)).toBe(true);
    });
  });

  describe("report and hide", () => {
    it("files one report per person and message, and refuses reports of your own message", async () => {
      const id = randomUUID();
      await sendChatMessage(male.client, { id, planId: plans.open, body: "rude remark" });

      const first = await reportChatMessage(female.client, {
        messageId: id,
        reason: "harassment",
        details: "rude to a new member",
      });
      const second = await reportChatMessage(female.client, { messageId: id, reason: "spam" });
      expect(first).toEqual({ ok: true });
      expect(second).toEqual({ ok: true });
      const { data } = await female.client
        .from("reports")
        .select("reason")
        .eq("target_type", "message")
        .eq("target_id", id);
      expect(data).toEqual([{ reason: "harassment" }]);

      const own = await reportChatMessage(male.client, { messageId: id, reason: "spam" });
      expect(own.ok).toBe(false);
    });

    it("lets only a moderator hide a message, and hidden messages vanish for members", async () => {
      const id = randomUUID();
      await sendChatMessage(male.client, { id, planId: plans.open, body: "to be hidden" });

      expect(await hideChatMessage(female.client, id)).toBe(false);
      expect((await userMessages(female, plans.open)).some((m) => m.id === id)).toBe(true);

      expect(await hideChatMessage(admin.client, id)).toBe(true);
      expect((await userMessages(female, plans.open)).some((m) => m.id === id)).toBe(false);
      expect((await userMessages(male, plans.open)).some((m) => m.id === id)).toBe(false);
    });
  });
});
