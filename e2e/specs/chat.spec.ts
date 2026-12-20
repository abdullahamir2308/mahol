import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
  cityBySlug,
  cleanup,
  createPlan,
  daysFromNow,
  joinAs,
  liveCategories,
  loginInBrowser,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
  type Session,
} from "./_w15/supabase";

/**
 * S10 plan chat (/p/[id]/chat), W2.3. Real browsers against the local Supabase stack, real
 * Realtime, real RLS: two members talk, a non-member and a man on a women-only plan get nothing, a
 * message is reported and hidden by a moderator, the ten-a-minute limit is explained, and messages
 * written on a dead connection are delivered once when it comes back.
 *
 * Every chat here has its own plan and (where messages are sent) its own sender: the database limits
 * each person to 10 messages a minute across all plans, so specs must not share a sender's budget.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

let admin: Session;
let maleHost: Session;
let femaleHost: Session;
let male: Session;
let female: Session;
const created: string[] = [];
const plans = {
  talk: "",
  access: "",
  approval: "",
  women: "",
  moderation: "",
  rate: "",
  offline: "",
  paging: "",
  old: "",
  cancelled: "",
  urdu: "",
};

const title = (what: string) => unique(`E2E chat ${what}`);

async function newContext(browser: Browser, session: Session | null): Promise<BrowserContext> {
  const project = test.info().project.use;
  const context = await browser.newContext({ ...project });
  if (session) await loginInBrowser(context, session, project.baseURL!);
  return context;
}

/** Opens the chat and waits until it is hydrated and Realtime is subscribed. */
async function openChat(context: BrowserContext, planId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/p/${planId}/chat`);
  const room = page.locator("[data-chat-room]");
  await expect(room).toBeVisible();
  await hydrated(room);
  await expect(room).toHaveAttribute("data-connection", "live", { timeout: 20_000 });
  return page;
}

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

async function say(page: Page, text: string) {
  await box(page).fill(text);
  await send(page).click();
}

const bubble = (page: Page, text: string) =>
  page.locator('li[data-kind="user"]', { hasText: text });

/** Messages stored in the database for a plan (admin, bypasses RLS). */
async function stored(planId: string, text?: string) {
  let query = adminClient()
    .from("messages")
    .select("id, body, hidden_at, sender_id")
    .eq("plan_id", planId)
    .eq("kind", "user");
  if (text) query = query.eq("body", text);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

/**
 * The local seed lifts every rate limit so specs can run freely. The message limit is the thing under
 * test here, so put the real default (10 a minute) back for the duration of `run`, then restore.
 */
async function withMessageLimit<T>(limit: number, run: () => Promise<T>): Promise<T> {
  const db = adminClient();
  const { data, error } = await db
    .from("app_settings")
    .select("rate_limits")
    .eq("id", true)
    .single();
  if (error) throw error;
  const original = (data.rate_limits ?? {}) as Record<string, number>;
  const set = (rate_limits: Record<string, number>) =>
    db.from("app_settings").update({ rate_limits }).eq("id", true);
  const applied = await set({ ...original, msg: limit });
  if (applied.error) throw applied.error;
  try {
    return await run();
  } finally {
    await set(original);
  }
}

test.beforeAll(async () => {
  [admin, maleHost, femaleHost, male, female] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("femaleHost"),
    signIn("male"),
    signIn("female"),
  ]);
  const city = await cityBySlug(admin.client, "islamabad");
  const [category] = await liveCategories(admin.client);
  const base = { cityId: city.id, categoryId: category!.id, startsAt: daysFromNow(3, 2) };
  const open = (what: string, host: Session = maleHost) =>
    createPlan({ ...base, host, title: title(what), joinMode: "open", capacity: 8 });

  plans.talk = await open("talk");
  plans.access = await open("access");
  plans.moderation = await open("moderation");
  plans.rate = await open("rate");
  plans.offline = await open("offline");
  plans.paging = await open("paging");
  plans.old = await open("old");
  plans.cancelled = await open("cancelled");
  plans.urdu = await open("urdu");
  plans.approval = await createPlan({
    ...base,
    host: maleHost,
    title: title("approval"),
    joinMode: "approval",
  });
  plans.women = await createPlan({
    ...base,
    host: femaleHost,
    title: title("women"),
    joinMode: "open",
    audience: "women_only",
  });
  created.push(...Object.values(plans));

  for (const id of [
    plans.talk,
    plans.access,
    plans.moderation,
    plans.offline,
    plans.paging,
    plans.old,
    plans.cancelled,
    plans.urdu,
  ]) {
    await joinAs(male, id);
  }
  for (const id of [plans.talk, plans.moderation, plans.access]) await joinAs(female, id);
  await joinAs(admin, plans.moderation); // a moderator who is also a member
  await joinAs(femaleHost, plans.rate);
  await joinAs(female, plans.women);
  await joinAs(female, plans.offline);
  await joinAs(femaleHost, plans.approval); // waiting for the host's answer
  await joinAs(female, plans.urdu);

  // 70 messages for the pagination spec, one minute apart, inserted by the admin client (no limit).
  const base70 = Date.now() - 4 * 3_600_000;
  const rows = Array.from({ length: 70 }, (_, i) => ({
    plan_id: plans.paging,
    sender_id: maleHost.userId,
    kind: "user" as const,
    body: `history ${String(i + 1).padStart(2, "0")}`,
    created_at: new Date(base70 + i * 60_000).toISOString(),
  }));
  const { error } = await adminClient().from("messages").insert(rows);
  if (error) throw error;

  // A chat that closed: the plan ended more than 14 days ago.
  const long = daysFromNow(-20);
  const { error: oldError } = await adminClient()
    .from("plans")
    .update({
      starts_at: long.toISOString(),
      ends_at: new Date(long.getTime() + 3 * 3_600_000).toISOString(),
    })
    .eq("id", plans.old);
  if (oldError) throw oldError;
  const { error: cancelError } = await maleHost.client
    .from("plans")
    .update({ status: "cancelled" })
    .eq("id", plans.cancelled);
  if (cancelError) throw cancelError;
});

test.afterAll(async () => {
  await cleanup(admin, created);
});

test.describe("talking", () => {
  test("two members chat in real time, with joins shown as system messages", async ({
    browser,
  }) => {
    const a = await newContext(browser, male);
    const b = await newContext(browser, female);
    try {
      const [pa, pb] = [await openChat(a, plans.talk), await openChat(b, plans.talk)];

      // Joins are announced by the database as system messages, styled apart from people's messages.
      await expect(
        pa.locator('li[data-kind="system"][data-event="member_joined"]').first(),
      ).toBeVisible();
      await expect(pa.locator('li[data-kind="system"]').first()).toContainText("joined the plan");

      await say(pa, "Salam everyone, bringing the ball");
      await expect(bubble(pa, "bringing the ball")).toHaveAttribute("data-own", "true");
      // It reaches the other browser without a reload.
      await expect(bubble(pb, "bringing the ball")).toBeVisible({ timeout: 15_000 });
      await expect(bubble(pb, "bringing the ball")).not.toHaveAttribute("data-own", "true");

      await say(pb, "See you at 6");
      await expect(bubble(pa, "See you at 6")).toBeVisible({ timeout: 15_000 });
      // Delivered once, whatever the realtime echo and the insert answer did.
      await expect(bubble(pa, "bringing the ball")).toHaveCount(1);
      expect(await stored(plans.talk, "Salam everyone, bringing the ball")).toHaveLength(1);
    } finally {
      await a.close();
      await b.close();
    }
  });

  test("the plan page links members to the chat, and only members", async ({ browser }) => {
    const member = await newContext(browser, male);
    const outsider = await newContext(browser, femaleHost);
    try {
      const page = await member.newPage();
      await page.goto(`/p/${plans.talk}`);
      const link = page.getByRole("link", { name: "Open chat" });
      await expect(link).toBeVisible();
      await hydrated(page.locator("main"));
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/p/${plans.talk}/chat$`));
      await expect(page.locator("[data-chat-room]")).toBeVisible();

      const other = await outsider.newPage();
      await other.goto(`/p/${plans.talk}`);
      await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(other.getByRole("link", { name: "Open chat" })).toHaveCount(0);
    } finally {
      await member.close();
      await outsider.close();
    }
  });
});

test.describe("who gets nothing", () => {
  test("non-members, pending requests and logged-out visitors never see messages", async ({
    browser,
  }) => {
    const secret = unique("secret chatter");
    const { error } = await adminClient()
      .from("messages")
      .insert({ plan_id: plans.access, sender_id: maleHost.userId, kind: "user", body: secret });
    if (error) throw error;

    // Not joined at all.
    const outsider = await newContext(browser, femaleHost);
    const page = await outsider.newPage();
    await page.goto(`/p/${plans.access}/chat`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Chat is for people who are going" }),
    ).toBeVisible();
    await expect(page.getByText(secret)).toHaveCount(0);
    await expect(page.locator("[data-chat-room]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "View plan" })).toHaveAttribute(
      "href",
      `/p/${plans.access}`,
    );
    await outsider.close();

    // Waiting for the host's answer.
    const pending = await newContext(browser, femaleHost);
    const waiting = await pending.newPage();
    await waiting.goto(`/p/${plans.approval}/chat`);
    await expect(
      waiting.getByRole("heading", { level: 1, name: "Chat opens once the host approves you" }),
    ).toBeVisible();
    await pending.close();

    // Logged out: sent to sign in, and brought back to the chat afterwards.
    const anon = await newContext(browser, null);
    const visitor = await anon.newPage();
    await visitor.goto(`/p/${plans.access}/chat`);
    await expect(visitor).toHaveURL(new RegExp(`/sign-in\\?next=%2Fp%2F${plans.access}%2Fchat`));
    await anon.close();

    // The data layer says the same thing as the page: RLS returns no rows and refuses inserts.
    const read = await femaleHost.client.from("messages").select("id").eq("plan_id", plans.access);
    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);
    const write = await femaleHost.client
      .from("messages")
      .insert({ plan_id: plans.access, body: "let me in" });
    expect(write.error).not.toBeNull();
    expect(await stored(plans.access, "let me in")).toHaveLength(0);
  });

  test("a man gets no chat, no messages and no hint of a women-only plan", async ({ browser }) => {
    await adminClient().from("messages").insert({
      plan_id: plans.women,
      sender_id: femaleHost.userId,
      kind: "user",
      body: "women only secret",
    });

    const context = await newContext(browser, male);
    const page = await context.newPage();
    await page.goto(`/p/${plans.women}/chat`);
    // Exactly the page a missing plan gives.
    await expect(
      page.getByRole("heading", { level: 1, name: "This plan isn't available" }),
    ).toBeVisible();
    await expect(page.getByText("women only secret")).toHaveCount(0);
    await context.close();

    const read = await male.client.from("messages").select("id").eq("plan_id", plans.women);
    expect(read.data).toEqual([]);
    const write = await male.client
      .from("messages")
      .insert({ plan_id: plans.women, body: "hello" });
    expect(write.error).not.toBeNull();

    // A made-up id answers the same way.
    const ghost = await newContext(browser, male);
    const ghostPage = await ghost.newPage();
    await ghostPage.goto("/p/00000000-0000-4000-8000-000000000999/chat");
    await expect(
      ghostPage.getByRole("heading", { level: 1, name: "This plan isn't available" }),
    ).toBeVisible();
    await ghost.close();
  });

  test("a chat closes 14 days after the plan ended; a cancelled plan is read-only", async ({
    browser,
  }) => {
    const old = await newContext(browser, male);
    const page = await old.newPage();
    await page.goto(`/p/${plans.old}/chat`);
    await expect(
      page.getByRole("heading", { level: 1, name: "This chat has closed" }),
    ).toBeVisible();
    await expect(page.getByText(/Chats close 14 days after a plan ends/)).toBeVisible();
    await expect(page.locator("[data-chat-room]")).toHaveCount(0);
    await old.close();

    const cancelled = await newContext(browser, male);
    const room = await openChat(cancelled, plans.cancelled);
    await expect(
      room.getByText("This plan was cancelled. You can still read the chat."),
    ).toBeVisible();
    await expect(box(room)).toHaveCount(0);
    await expect(room.getByText("You can read this chat, but not write in it.")).toBeVisible();
    await cancelled.close();
  });
});

test.describe("report and moderation", () => {
  test("a member reports a message; a moderator hides it and it vanishes for the others", async ({
    browser,
  }) => {
    const a = await newContext(browser, male);
    const b = await newContext(browser, female);
    const m = await newContext(browser, admin);
    try {
      const [pa, pb, pm] = [
        await openChat(a, plans.moderation),
        await openChat(b, plans.moderation),
        await openChat(m, plans.moderation),
      ];
      const rude = unique("rude remark");
      await say(pa, rude);
      await expect(bubble(pb, rude)).toBeVisible({ timeout: 15_000 });
      await expect(bubble(pm, rude)).toBeVisible({ timeout: 15_000 });

      // Your own messages have no menu.
      await expect(bubble(pa, rude).getByRole("button")).toHaveCount(0);

      // B reports it: reason picker, optional details, confirmation.
      await bubble(pb, rude)
        .getByRole("button", { name: /More options for the message from/ })
        .click();
      const sheet = pb.getByRole("dialog", { name: "Message options" });
      await expect(sheet.getByRole("button", { name: "Hide message" })).toHaveCount(0); // not a moderator
      await sheet.getByRole("button", { name: "Report message" }).click();
      const form = pb.getByRole("dialog", { name: "Report this message" });
      await expect(form.getByRole("button", { name: "Send report" })).toBeDisabled();
      await form.getByRole("radio", { name: "Harassment or bullying" }).check();
      await form.getByRole("textbox", { name: /Anything else/ }).fill("Rude to a new member");
      await form.getByRole("button", { name: "Send report" }).click();
      await expect(pb.getByRole("dialog", { name: "Thanks, we got your report" })).toBeVisible();
      await pb.getByRole("button", { name: "Done" }).click();
      await expect(pb.getByRole("dialog")).toHaveCount(0);

      const message = (await stored(plans.moderation, rude))[0]!;
      const { data: reports } = await adminClient()
        .from("reports")
        .select("reporter_id, reason, status, details")
        .eq("target_type", "message")
        .eq("target_id", message.id);
      expect(reports).toEqual([
        {
          reporter_id: female.userId,
          reason: "harassment",
          status: "open",
          details: "Rude to a new member",
        },
      ]);

      // Reporting the same message again is idempotent (one open report per person).
      await bubble(pb, rude)
        .getByRole("button", { name: /More options/ })
        .click();
      await pb.getByRole("button", { name: "Report message" }).click();
      await pb.getByRole("radio", { name: "Spam or ads" }).check();
      await pb.getByRole("button", { name: "Send report" }).click();
      await expect(pb.getByRole("dialog", { name: "Thanks, we got your report" })).toBeVisible();
      await pb.getByRole("button", { name: "Done" }).click();
      const { data: again } = await adminClient()
        .from("reports")
        .select("id")
        .eq("target_type", "message")
        .eq("target_id", message.id);
      expect(again).toHaveLength(1);

      // The moderator (also a member) hides it.
      await bubble(pm, rude)
        .getByRole("button", { name: /More options/ })
        .click();
      await pm
        .getByRole("dialog", { name: "Message options" })
        .getByRole("button", { name: "Hide message" })
        .click();
      await expect(pm.getByText("Message hidden")).toBeVisible();
      await expect(bubble(pm, rude)).toHaveCount(0);
      expect((await stored(plans.moderation, rude))[0]!.hidden_at).not.toBeNull();

      // Others lose it the next time their chat catches up (Realtime can't tell them: a hidden row
      // no longer passes their read policy). Dropping the connection and restoring it triggers that.
      await b.setOffline(true);
      await expect(pb.locator("[data-chat-room]")).toHaveAttribute("data-connection", "offline");
      await b.setOffline(false);
      await expect(bubble(pb, rude)).toHaveCount(0, { timeout: 20_000 });
      // And a fresh load never shows it to anyone.
      await pa.reload();
      await expect(pa.locator("[data-chat-room]")).toBeVisible();
      await expect(bubble(pa, rude)).toHaveCount(0);
    } finally {
      await a.close();
      await b.close();
      await m.close();
    }
  });
});

test.describe("limits", () => {
  test("a message over the 10-a-minute limit is not sent, and says why", async ({ browser }) => {
    await withMessageLimit(10, async () => {
      const context = await newContext(browser, femaleHost);
      try {
        const page = await openChat(context, plans.rate);
        // Send until the database says stop. A fresh stack stops at the 11th message; a re-run inside
        // the same minute stops sooner because the earlier run's messages still count.
        let sentCount = 0;
        let refused = "";
        for (let i = 1; i <= 12 && !refused; i++) {
          const text = `quick ${String(i).padStart(2, "0")}`;
          await say(page, text);
          const item = bubble(page, text);
          await expect(item).toHaveAttribute("data-status", /^(sent|failed)$/, { timeout: 15_000 });
          if ((await item.getAttribute("data-status")) === "sent") sentCount++;
          else refused = text;
        }
        expect(refused, "the limit must stop a 12th message at the latest").not.toBe("");
        expect(sentCount).toBeLessThanOrEqual(10);

        const failed = bubble(page, refused);
        await expect(failed).toContainText("Not sent");
        await expect(failed).toContainText("You can send 10 a minute");
        await expect(failed.getByRole("button", { name: "Retry" })).toBeVisible();
        expect(await stored(plans.rate, refused)).toHaveLength(0);
        expect((await stored(plans.rate)).length).toBe(sentCount);

        // Delete drops it for good; it never comes back after a reload.
        await failed.getByRole("button", { name: "Delete" }).click();
        await expect(bubble(page, refused)).toHaveCount(0);
        await page.reload();
        await expect(page.locator("[data-chat-room]")).toBeVisible();
        await expect(bubble(page, refused)).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("a flaky connection", () => {
  test("messages written offline are queued and delivered once when the connection returns", async ({
    browser,
  }) => {
    const a = await newContext(browser, male);
    const b = await newContext(browser, female);
    try {
      const [pa, pb] = [await openChat(a, plans.offline), await openChat(b, plans.offline)];
      await a.setOffline(true);
      const banner = pa.getByRole("status").filter({ hasText: "You're offline" });
      await expect(banner).toBeVisible();

      await say(pa, "typed while offline");
      const mine = bubble(pa, "typed while offline");
      await expect(mine).toHaveAttribute("data-status", "pending");
      await expect(mine).toContainText("Sending");
      await expect(banner).toContainText("1 message waiting to send");
      await expect(bubble(pb, "typed while offline")).toHaveCount(0);

      await a.setOffline(false);
      await expect(mine).toHaveAttribute("data-status", "sent", { timeout: 25_000 });
      await expect(banner).toHaveCount(0);
      await expect(bubble(pb, "typed while offline")).toHaveCount(1, { timeout: 20_000 });
      await expect(bubble(pa, "typed while offline")).toHaveCount(1);
      expect(await stored(plans.offline, "typed while offline")).toHaveLength(1);

      // The other side's messages written while A was away show up too (catch-up after reconnect).
      await a.setOffline(true);
      await say(pb, "said while you were away");
      await a.setOffline(false);
      await expect(bubble(pa, "said while you were away")).toBeVisible({ timeout: 25_000 });
    } finally {
      await a.close();
      await b.close();
    }
  });

  test("a queued message survives a reload and, with a lost answer, is still posted once", async ({
    browser,
  }) => {
    const context = await newContext(browser, male);
    try {
      const page = await openChat(context, plans.offline);
      // The server gets the first attempt but the answer is lost; later attempts fail outright.
      let attempts = 0;
      await page.route("**/rest/v1/messages*", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        attempts++;
        if (attempts === 1) {
          await route.fetch(); // the row is stored...
          return route.abort("failed"); // ...but the browser never hears about it
        }
        return route.abort("failed");
      });
      await say(page, "answer lost");
      await expect(bubble(page, "answer lost")).toHaveAttribute("data-status", "pending");
      await expect
        .poll(() => stored(plans.offline, "answer lost").then((rows) => rows.length))
        .toBe(1);

      // Reload: the message is still there as pending (restored from sessionStorage), with its id.
      await page.unroute("**/rest/v1/messages*");
      await page.reload();
      await expect(page.locator("[data-chat-room]")).toBeVisible();
      // Same id on retry: the database says "duplicate", the app counts it as sent. One row, one bubble.
      await expect(bubble(page, "answer lost")).toHaveAttribute("data-status", "sent", {
        timeout: 25_000,
      });
      await expect(bubble(page, "answer lost")).toHaveCount(1);
      expect(await stored(plans.offline, "answer lost")).toHaveLength(1);
    } finally {
      await context.close();
    }
  });
});

test.describe("history", () => {
  test("shows the newest messages first and pages upward without losing your place", async ({
    browser,
  }) => {
    const context = await newContext(browser, male);
    try {
      const page = await openChat(context, plans.paging);
      // Every row, people and system. The 30 newest rows are the join notice (written just now) and history 70..42.
      const users = page.locator("li[data-kind]");
      await expect(users).toHaveCount(30);
      await expect(bubble(page, "history 70")).toBeVisible();
      await expect(bubble(page, "history 42")).toHaveCount(1);
      await expect(bubble(page, "history 41")).toHaveCount(0);

      const log = page.getByRole("log", { name: "Messages" });
      // The newest message is in view at the bottom.
      await expect(async () => {
        const gap = await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
        expect(gap).toBeLessThan(8);
      }).toPass();

      // Scrolling to the top loads the next page; the message that was at the top stays under the thumb.
      await log.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(users).toHaveCount(60, { timeout: 15_000 });
      await expect(bubble(page, "history 12")).toHaveCount(1);
      await expect(bubble(page, "history 11")).toHaveCount(0);
      const anchor = bubble(page, "history 42");
      await expect(anchor).toBeInViewport({ ratio: 0.1 });

      await log.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(users).toHaveCount(71, { timeout: 15_000 });
      await expect(page.getByText("This is the start of the chat")).toBeVisible();
      await expect(page.getByRole("button", { name: "Show earlier messages" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

test.describe("Urdu and layout", () => {
  test("renders right to left in Urdu with no horizontal overflow", async ({
    browser,
  }, testInfo) => {
    const context = await newContext(browser, male);
    const origin = new URL(testInfo.project.use.baseURL!).hostname;
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ur", domain: origin, path: "/" }]);
    try {
      const page = await openChat(context, plans.urdu);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("textbox", { name: "پیغام" })).toBeVisible();
      await expect(page.getByRole("button", { name: "بھیجیں" })).toBeVisible();
      await page
        .getByRole("textbox", { name: "پیغام" })
        .fill("السلام علیکم، میں وقت پر پہنچ جاؤں گا");
      await page.getByRole("button", { name: "بھیجیں" }).click();
      const mine = bubble(page, "السلام علیکم");
      await expect(mine).toHaveAttribute("data-status", "sent");
      // The system messages are in Urdu too.
      await expect(page.locator('li[data-kind="system"]').first()).toContainText("پلان");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      // Your message sits on the end side, which is the left in right-to-left.
      const bubbleBox = (await mine.locator("p").boundingBox())!;
      const viewport = page.viewportSize()!;
      expect(bubbleBox.x + bubbleBox.width / 2).toBeLessThan(viewport.width / 2);
      await page.screenshot({ path: testInfo.outputPath("chat-ur-rtl.png"), fullPage: false });
    } finally {
      await context.close();
    }
  });
});
