import { describe, expect, it } from "vitest";
import { createLogger } from "../../../../supabase/functions/_shared/log.ts";
import type { PushOutcome, PushTarget } from "../../../../supabase/functions/_shared/webpush.ts";
import {
  BACKOFF_MINUTES,
  createNotifyHandler,
  MAX_ATTEMPTS,
  processNotification,
  type NotifyDeps,
} from "../../../../supabase/functions/notify/handler.ts";
import {
  captureLogs,
  clock,
  FCM,
  memoryStore,
  MOZ,
  NOTIFICATION_ID,
  notification,
  PLAN,
  subscription,
  USER,
} from "./fixtures.ts";

const VAPID = { subject: "mailto:ops@example.test", publicKey: "pub", privateKey: "priv" };
const NOON_KARACHI = "2027-03-10T07:00:00.000Z";
const ONE_AM_KARACHI = "2027-03-10T20:00:00.000Z";
const WNS = "https://db5.notify.windows.com/w/device-3-SECRET-ID";
const ok: PushOutcome = { kind: "ok", status: 201 };
const gone: PushOutcome = { kind: "gone", status: 410, reason: "http_410" };
const down: PushOutcome = { kind: "retry", status: 503, reason: "http_503" };
const refused: PushOutcome = { kind: "rejected", status: 400, reason: "http_400" };
/** The push service refused our VAPID credentials: classified as retry, never as a bad device. */
const credentials = (status: 401 | 403): PushOutcome => ({
  kind: "retry",
  status,
  reason: `http_${status}`,
});

type Sent = { target: PushTarget; payload: Record<string, unknown>; options: unknown };

function setup(
  store: ReturnType<typeof memoryStore>,
  respond: (target: PushTarget) => PushOutcome = () => ok,
  nowIso = NOON_KARACHI,
) {
  const sent: Sent[] = [];
  const time = clock(nowIso);
  const logs = captureLogs();
  const deps: NotifyDeps = {
    store,
    secret: "s3cret",
    vapid: VAPID,
    now: time.now,
    log: logs.log,
    send: async (target, payload, _vapid, options) => {
      sent.push({ target, payload: JSON.parse(payload) as Record<string, unknown>, options });
      return respond(target);
    },
  };
  const run = (id = NOTIFICATION_ID) => processNotification(deps, id);
  const row = (id = NOTIFICATION_ID) => store.notifications.get(id);
  return { deps, run, row, sent, time, ...logs };
}

describe("delivery", () => {
  it("sends the localised notification to every device and marks the row sent", async () => {
    const store = memoryStore([notification()], [subscription("a", FCM), subscription("b", MOZ)], {
      locale: "ur",
      prefs: null,
      timezone: "Asia/Karachi",
    });
    const { run, row, sent, lines } = setup(store);

    expect(await run()).toEqual({ status: "sent", devices: 2 });

    expect(sent.map((s) => s.target.endpoint).sort()).toEqual([FCM, MOZ].sort());
    expect(sent[0]?.payload).toMatchObject({
      v: 1,
      type: "request_approved",
      title: "آپ جا رہے ہیں",
      url: `/p/${PLAN}`,
      lang: "ur",
      tag: `request_approved:${NOTIFICATION_ID}`,
    });
    expect(sent[0]?.payload.body).toContain("Sunday cricket");
    expect(row()).toMatchObject({
      delivery_status: "sent",
      attempts: 1,
      last_error: null,
      sent_at: NOON_KARACHI,
    });
    expect(lines.at(-1)).toMatchObject({
      level: "info",
      msg: "notify.sent",
      type: "request_approved",
      attempt: 1,
      devices_ok: 2,
    });
  });

  it("renders in English for an English profile", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const { run, sent } = setup(store);
    await run();
    expect(sent[0]?.payload).toMatchObject({ title: "You're going", lang: "en" });
  });

  it("asks push services to hold plan-day reminders for an hour at high urgency, others for a day", async () => {
    const store = memoryStore(
      [
        notification({ id: "r1", type: "reminder_2h" }),
        notification({ id: "p1", type: "plan_updated" }),
      ],
      [subscription("a")],
    );
    const { run, sent } = setup(store);
    await run("r1");
    await run("p1");
    expect(sent[0]?.options).toEqual({ ttl: 3600, urgency: "high" });
    expect(sent[1]?.options).toEqual({ ttl: 86400, urgency: "normal" });
  });

  it("logs one structured line per attempt with type and latency, and no personal data", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const time = clock(NOON_KARACHI);
    const written: string[] = [];
    const deps: NotifyDeps = {
      store,
      secret: "x",
      vapid: VAPID,
      now: time.now,
      log: createLogger("notify", (line) => written.push(line), time.now),
      send: async () => {
        time.advance(120);
        return ok;
      },
    };
    await processNotification(deps, NOTIFICATION_ID);

    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0] as string)).toMatchObject({
      level: "info",
      msg: "notify.sent",
      service: "notify",
      type: "request_approved",
      latency_ms: 120,
    });
    for (const secret of [
      FCM,
      "SECRET-TOKEN",
      USER,
      "Sunday cricket",
      "Sana",
      "p256dh",
      "auth-a",
    ]) {
      expect(written[0]).not.toContain(secret);
    }
  });
});

describe("idempotency and guards", () => {
  it.each(["sent", "skipped", "dead"] as const)(
    "does nothing for a row that is already %s",
    async (status) => {
      const store = memoryStore([notification({ delivery_status: status })], [subscription("a")]);
      const { run, sent } = setup(store);
      expect(await run()).toEqual({ status: "noop", reason: status });
      expect(sent).toHaveLength(0);
      expect(store.calls).toEqual(["getNotification"]);
    },
  );

  it("reports an unknown id", async () => {
    const { run } = setup(memoryStore([]));
    expect(await run("22222222-2222-4222-8222-222222222222")).toEqual({ status: "not_found" });
  });

  it("leaves a row that is not due yet for the sweep", async () => {
    const later = "2027-03-10T09:00:00.000Z";
    const store = memoryStore([notification({ deliver_after: later })], [subscription("a")]);
    const { run, row, sent } = setup(store);
    expect(await run()).toEqual({ status: "deferred", reason: "not_due", deliver_after: later });
    expect(sent).toHaveLength(0);
    expect(row()?.attempts).toBe(0);
  });

  it("tolerates a few seconds of clock skew between the database and the function", async () => {
    const store = memoryStore(
      [notification({ deliver_after: "2027-03-10T07:00:03.000Z" })],
      [subscription("a")],
    );
    expect((await setup(store).run()).status).toBe("sent");
  });

  it("does not let two invocations deliver the same row (the loser sees busy)", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    store.failures.claim = true;
    const { run, sent } = setup(store);
    expect(await run()).toEqual({ status: "busy" });
    expect(sent).toHaveLength(0);
  });

  it("dead-letters a row that has already used all its attempts", async () => {
    const store = memoryStore(
      [notification({ attempts: MAX_ATTEMPTS, delivery_status: "failed", last_error: "http_503" })],
      [subscription("a")],
    );
    const { run, row, sent } = setup(store);
    expect(await run()).toEqual({ status: "dead", reason: "max_attempts" });
    expect(sent).toHaveLength(0);
    expect(row()).toMatchObject({ delivery_status: "dead", last_error: "http_503" });
  });

  it("skips a reminder that is hours late instead of sending stale news", async () => {
    const store = memoryStore(
      [notification({ type: "reminder_2h", deliver_after: "2027-03-10T04:00:00.000Z" })],
      [subscription("a")],
    );
    const { run, sent } = setup(store);
    expect(await run()).toEqual({ status: "skipped", reason: "stale" });
    expect(sent).toHaveLength(0);
  });

  it("skips when the recipient no longer exists", async () => {
    const store = memoryStore([notification()], [subscription("a")], null);
    const { run, sent } = setup(store);
    expect(await run()).toEqual({ status: "skipped", reason: "recipient_missing" });
    expect(sent).toHaveLength(0);
  });
});

describe("preferences", () => {
  it("skips a notification whose category the person turned off, and says so", async () => {
    const store = memoryStore([notification({ type: "chat_message" })], [subscription("a")], {
      locale: "en",
      prefs: { chat: false },
      timezone: "Asia/Karachi",
    });
    const { run, row, sent, lines } = setup(store);
    expect(await run()).toEqual({ status: "skipped", reason: "pref_off" });
    expect(sent).toHaveLength(0);
    expect(row()).toMatchObject({
      delivery_status: "skipped",
      last_error: "skipped: chat notifications are off",
      attempts: 0,
    });
    expect(lines.at(-1)).toMatchObject({
      msg: "notify.skipped",
      reason: "pref_off",
      category: "chat",
    });
  });

  it("still delivers the non-optional types when every category is off", async () => {
    const prefs = { chat: false, reminders: false, requests: false, social: false };
    const store = memoryStore(
      [notification({ id: "c", type: "plan_cancelled" })],
      [subscription("a")],
      { locale: "en", prefs, timezone: "Asia/Karachi" },
    );
    expect((await setup(store).run("c")).status).toBe("sent");
  });

  it("checks preferences before quiet hours: an opted-out message is skipped, not held", async () => {
    const store = memoryStore(
      [notification({ type: "chat_message", deliver_after: ONE_AM_KARACHI })],
      [subscription("a")],
      { locale: "en", prefs: { chat: false }, timezone: "Asia/Karachi" },
    );
    expect((await setup(store, () => ok, ONE_AM_KARACHI).run()).status).toBe("skipped");
  });
});

describe("quiet hours", () => {
  it("holds a night-time chat message until 08:00 Karachi without spending an attempt", async () => {
    const store = memoryStore(
      [notification({ type: "chat_message", deliver_after: ONE_AM_KARACHI })],
      [subscription("a")],
    );
    const { run, row, sent, lines } = setup(store, () => ok, ONE_AM_KARACHI);

    expect(await run()).toEqual({
      status: "deferred",
      reason: "quiet_hours",
      deliver_after: "2027-03-11T03:00:00.000Z",
    });
    expect(sent).toHaveLength(0);
    expect(row()).toMatchObject({
      delivery_status: "pending",
      attempts: 0,
      deliver_after: "2027-03-11T03:00:00.000Z",
    });
    expect(lines.at(-1)).toMatchObject({ msg: "notify.deferred", reason: "quiet_hours" });
  });

  it("delivers the held message when the sweep posts it again after 08:00", async () => {
    const store = memoryStore(
      [notification({ type: "chat_message", deliver_after: ONE_AM_KARACHI })],
      [subscription("a")],
    );
    const { run, sent, time } = setup(store, () => ok, ONE_AM_KARACHI);
    await run();
    time.set("2027-03-11T02:59:00.000Z"); // 07:59 local: not due yet
    expect((await run()).status).toBe("deferred");
    time.set("2027-03-11T03:05:00.000Z"); // the 08:05 sweep
    expect((await run()).status).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("does not hold reminder_2h or confirm_request at night", async () => {
    for (const type of ["reminder_2h", "confirm_request"]) {
      const store = memoryStore(
        [notification({ type, deliver_after: ONE_AM_KARACHI })],
        [subscription("a")],
      );
      expect((await setup(store, () => ok, ONE_AM_KARACHI).run()).status, type).toBe("sent");
    }
  });

  it("uses the recipient's city timezone: 01:00 in Karachi is mid-afternoon in New York", async () => {
    const newYork = { locale: "en", prefs: null, timezone: "America/New_York" } as const;
    const afternoon = memoryStore(
      [notification({ type: "chat_message", deliver_after: ONE_AM_KARACHI })],
      [subscription("a")],
      newYork,
    );
    expect((await setup(afternoon, () => ok, ONE_AM_KARACHI).run()).status).toBe("sent");

    const night = "2027-03-14T04:30:00.000Z"; // 23:30 EST; clocks go forward at 02:00
    const late = memoryStore(
      [notification({ type: "chat_message", deliver_after: night })],
      [subscription("a")],
      newYork,
    );
    expect(await setup(late, () => ok, night).run()).toEqual({
      status: "deferred",
      reason: "quiet_hours",
      deliver_after: "2027-03-14T12:00:00.000Z",
    });
  });

  it("falls back to Karachi when the city has no timezone", async () => {
    const store = memoryStore(
      [notification({ type: "chat_message", deliver_after: ONE_AM_KARACHI })],
      [subscription("a")],
      { locale: "en", prefs: null, timezone: null },
    );
    expect((await setup(store, () => ok, ONE_AM_KARACHI).run()).status).toBe("deferred");
  });
});

describe("subscriptions", () => {
  it("skips (does not fail) when the person has no device subscribed", async () => {
    const store = memoryStore([notification()], []);
    const { run, row } = setup(store);
    expect(await run()).toEqual({ status: "skipped", reason: "no_subscription" });
    expect(row()).toMatchObject({ delivery_status: "skipped", attempts: 0 });
  });

  it("never posts to an endpoint that is not a known push service, and removes the row", async () => {
    const store = memoryStore(
      [notification()],
      [
        subscription("meta", "https://169.254.169.254/latest/meta-data"),
        subscription("plain", "http://fcm.googleapis.com/x"),
      ],
    );
    const { run, sent } = setup(store);
    expect(await run()).toEqual({ status: "skipped", reason: "no_subscription" });
    expect(sent).toHaveLength(0);
    expect(store.subs.size).toBe(0);
  });

  it("deletes a subscription answered with 404/410 and still succeeds on the other device", async () => {
    const store = memoryStore(
      [notification()],
      [subscription("old", FCM), subscription("new", MOZ)],
    );
    const { run } = setup(store, (target) => (target.endpoint === FCM ? gone : ok));
    expect(await run()).toEqual({ status: "sent", devices: 1 });
    expect([...store.subs.keys()]).toEqual(["new"]);
  });

  it("marks the row skipped when every subscription had expired", async () => {
    const store = memoryStore([notification()], [subscription("old", FCM)]);
    const { run, row, lines } = setup(store, () => gone);
    expect(await run()).toEqual({ status: "skipped", reason: "subscriptions_expired" });
    expect(store.subs.size).toBe(0);
    expect(row()).toMatchObject({
      delivery_status: "skipped",
      last_error: "skipped: all push subscriptions expired",
    });
    expect(lines.at(-1)).toMatchObject({
      msg: "notify.skipped",
      reason: "subscriptions_expired",
      devices_gone: 1,
    });
  });

  it("resets a subscription's failure count after it works again", async () => {
    const store = memoryStore([notification()], [subscription("a", FCM, 2)]);
    await setup(store).run();
    expect(store.subs.get("a")?.failed_count).toBe(0);
  });

  it("does not turn a delivered push into a failure when clean-up fails", async () => {
    const store = memoryStore([notification()], [subscription("a", FCM), subscription("b", MOZ)]);
    store.failures.delete = true;
    const { run, lines } = setup(store, (target) => (target.endpoint === FCM ? gone : ok));
    expect((await run()).status).toBe("sent");
    expect(lines.some((line) => line.msg === "notify.housekeeping_failed")).toBe(true);
  });
});

describe("retries and the dead letter", () => {
  it("marks a transient failure failed, keeps the error and backs off", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const { run, row, lines } = setup(store, () => down);
    expect(await run()).toEqual({
      status: "failed",
      reason: "http_503",
      deliver_after: "2027-03-10T07:01:00.000Z",
    });
    expect(row()).toMatchObject({
      delivery_status: "failed",
      attempts: 1,
      last_error: "http_503",
      deliver_after: "2027-03-10T07:01:00.000Z",
    });
    // A push-service outage must not cost anyone their subscription.
    expect(store.subs.has("a")).toBe(true);
    expect(lines.at(-1)).toMatchObject({
      level: "warn",
      msg: "notify.failed",
      attempt: 1,
      final: false,
      retry_in_min: 1,
    });
  });

  it("retries on each sweep with growing waits, then dead-letters on the fifth failure", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const { run, row, time, lines } = setup(store, () => down);

    const waits: number[] = [];
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      const before = time.now().getTime();
      expect((await run()).status).toBe("failed");
      expect(row()).toMatchObject({ delivery_status: "failed", attempts: attempt });
      waits.push((Date.parse(row()?.deliver_after as string) - before) / 60_000);
      time.set(row()?.deliver_after as string); // the sweep fires once the row is due
    }
    expect(waits).toEqual([...BACKOFF_MINUTES]);

    expect(await run()).toEqual({ status: "dead", reason: "http_503" });
    expect(row()).toMatchObject({
      delivery_status: "dead",
      attempts: MAX_ATTEMPTS,
      last_error: "http_503",
    });
    expect(lines.at(-1)).toMatchObject({
      level: "error",
      msg: "notify.failed",
      attempt: MAX_ATTEMPTS,
      final: true,
    });

    // A late re-post of a dead letter is ignored.
    expect(await run()).toEqual({ status: "noop", reason: "dead" });
  });

  it("recovers: a failed row succeeds on a later attempt", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    let healthy = false;
    const { run, row, time } = setup(store, () => (healthy ? ok : down));
    await run();
    healthy = true;
    time.advance(2 * 60_000);
    expect((await run()).status).toBe("sent");
    expect(row()).toMatchObject({ delivery_status: "sent", attempts: 2, last_error: null });
  });

  it("does not retry while the backoff has not elapsed", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const { run, sent } = setup(store, () => down);
    await run();
    expect((await run()).status).toBe("deferred");
    expect(sent).toHaveLength(1);
  });

  it("dead-letters at once when the push service refuses the request itself", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    const { run, row } = setup(store, () => refused);
    expect(await run()).toEqual({ status: "dead", reason: "rejected: http_400" });
    expect(row()).toMatchObject({ delivery_status: "dead", attempts: 1 });
    expect(store.subs.get("a")?.failed_count).toBe(1);
  });

  it("counts refusals on the subscription but never deletes it for them", async () => {
    const store = memoryStore([notification()], [subscription("a", FCM, 40)]);
    await setup(store, () => refused).run();
    expect(store.subs.get("a")?.failed_count).toBe(41);
  });

  describe.each([401, 403] as const)(
    "the push service answers %i (VAPID credentials refused)",
    (status) => {
      it("retries with backoff, keeps the subscription, and logs notify.config_error", async () => {
        const store = memoryStore([notification()], [subscription("a", FCM, 2)]);
        const { run, row, lines } = setup(store, () => credentials(status));

        const result = await run();

        expect(result.status).toBe("failed");
        expect(row()).toMatchObject({ delivery_status: "failed", attempts: 1 });
        expect(row()?.last_error).toBe(`VAPID credentials refused (http_${status})`);
        expect(store.subs.has("a")).toBe(true);
        expect(store.subs.get("a")?.failed_count).toBe(2); // untouched: the device did nothing wrong
        expect(lines.find((line) => line.msg === "notify.config_error")).toMatchObject({
          level: "error",
          type: "request_approved",
          status,
          devices_refused: 1,
          devices_ok: 0,
        });
        expect(lines.at(-1)).toMatchObject({ level: "warn", msg: "notify.failed", final: false });
      });

      it("dead-letters only after the fifth attempt, still without touching the subscription", async () => {
        const store = memoryStore([notification()], [subscription("a")]);
        const { run, row, time } = setup(store, () => credentials(status));
        for (let attempt = 1; attempt <= 4; attempt++) {
          expect((await run()).status).toBe("failed");
          time.advance(31 * 60_000);
        }
        expect(await run()).toMatchObject({ status: "dead" });
        expect(row()).toMatchObject({ delivery_status: "dead", attempts: 5 });
        expect(store.subs.has("a")).toBe(true);
      });

      it("recovers once the keys are fixed: the same subscription then delivers", async () => {
        const store = memoryStore([notification()], [subscription("a")]);
        let fixed = false;
        const { run, row, time } = setup(store, () => (fixed ? ok : credentials(status)));
        await run();
        fixed = true;
        time.advance(2 * 60_000);
        expect((await run()).status).toBe("sent");
        expect(row()).toMatchObject({ delivery_status: "sent", attempts: 2, last_error: null });
      });

      it("still reports the problem when another device accepted the push", async () => {
        // After a key rotation some browsers hold old-key subscriptions and some hold new ones.
        const store = memoryStore(
          [notification()],
          [subscription("a", FCM), subscription("b", MOZ)],
        );
        const { run, lines } = setup(store, (t) => (t.endpoint === FCM ? credentials(status) : ok));
        expect(await run()).toEqual({ status: "sent", devices: 1 });
        expect(store.subs.has("a")).toBe(true);
        expect(lines.find((line) => line.msg === "notify.config_error")).toMatchObject({
          devices_refused: 1,
          devices_ok: 1,
        });
      });
    },
  );

  it("deletes subscriptions only when the push service says they are gone", async () => {
    const store = memoryStore(
      [notification()],
      [subscription("gone", FCM), subscription("refused", MOZ), subscription("down", WNS)],
    );
    const by = (target: PushTarget) =>
      target.endpoint === FCM ? gone : target.endpoint === MOZ ? refused : down;
    await setup(store, by).run();
    expect([...store.subs.keys()].sort()).toEqual(["down", "refused"]);
  });

  it("counts a partly failed delivery as sent, and a mixed failure as retryable", async () => {
    const half = memoryStore([notification()], [subscription("a", FCM), subscription("b", MOZ)]);
    expect(await setup(half, (t) => (t.endpoint === FCM ? down : ok)).run()).toEqual({
      status: "sent",
      devices: 1,
    });

    const mixed = memoryStore([notification()], [subscription("a", FCM), subscription("b", MOZ)]);
    expect((await setup(mixed, (t) => (t.endpoint === FCM ? down : refused)).run()).status).toBe(
      "failed",
    );
  });

  it("retries a type it does not know, so a deploy-order mix-up is visible and bounded", async () => {
    const store = memoryStore([notification({ type: "future_type" })], [subscription("a")]);
    const { run, row, sent } = setup(store);
    expect((await run()).status).toBe("failed");
    expect(sent).toHaveLength(0);
    expect(row()).toMatchObject({
      delivery_status: "failed",
      attempts: 1,
      last_error: "unknown notification type: future_type",
    });
  });

  it("summarises several identical errors on one line", async () => {
    const store = memoryStore([notification()], [subscription("a", FCM), subscription("b", MOZ)]);
    expect(await setup(store, () => down).run()).toMatchObject({ reason: "http_503 x2" });
  });
});

describe("HTTP handler", () => {
  function http(
    store = memoryStore([notification()], [subscription("a")]),
    overrides: Partial<NotifyDeps> = {},
  ) {
    const environment = setup(store);
    const handler = createNotifyHandler({ ...environment.deps, ...overrides });
    const call = (init: { headers?: Record<string, string>; body?: string } = {}) =>
      handler(
        new Request("https://project.supabase.co/functions/v1/notify", {
          method: "POST",
          headers: init.headers ?? {
            "x-notify-secret": "s3cret",
            "content-type": "application/json",
          },
          body: init.body ?? JSON.stringify({ notification_id: NOTIFICATION_ID }),
        }),
      );
    return { call, handler, store, ...environment };
  }
  const authed = { "x-notify-secret": "s3cret" };

  it("delivers when the secret and body are right", async () => {
    const { call, sent } = http();
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "sent", devices: 1 });
    expect(sent).toHaveLength(1);
  });

  it("rejects a missing or wrong secret before touching the database", async () => {
    const { call, store } = http();
    for (const headers of [
      {} as Record<string, string>,
      { "x-notify-secret": "wrong" },
      { "x-notify-secret": "s3cret2" },
      { "x-notify-secret": "" },
    ]) {
      expect((await call({ headers })).status).toBe(401);
    }
    expect(store.calls).toEqual([]);
  });

  it("refuses everything when no secret is configured (fail closed)", async () => {
    const { call, store } = http(undefined, { secret: undefined });
    expect((await call()).status).toBe(503);
    expect((await call({ headers: { "x-notify-secret": "" } })).status).toBe(503);
    expect(store.calls).toEqual([]);
  });

  it("answers 503 for a broken VAPID setup, after authentication, without using attempts", async () => {
    const { call, row } = http(undefined, {
      configProblem: "VAPID_PRIVATE_KEY must be 32 bytes, base64url",
    });
    expect((await call({ headers: { "x-notify-secret": "nope" } })).status).toBe(401);
    expect((await call()).status).toBe(503);
    expect(row()?.attempts).toBe(0);
  });

  it("only accepts POST", async () => {
    const { handler } = http();
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await handler(
        new Request("https://project.supabase.co/functions/v1/notify", { method, headers: authed }),
      );
      expect(response.status, method).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
    }
  });

  it("validates the body", async () => {
    const { call } = http();
    const post = (body: string) => call({ headers: authed, body });
    expect((await post("not json")).status).toBe(400);
    expect((await post("{}")).status).toBe(400);
    expect((await post("null")).status).toBe(400);
    expect((await post(JSON.stringify({ notification_id: "../etc/passwd" }))).status).toBe(400);
    expect((await post(JSON.stringify({ notification_id: { $ne: 1 } }))).status).toBe(400);
    expect((await post(JSON.stringify({ notification_id: "x".repeat(2000) }))).status).toBe(413);
  });

  it("accepts a numeric id (bigint keys) and reports unknown rows as 404", async () => {
    const { call } = http(memoryStore([notification({ id: "42" })], [subscription("a")]));
    const post = (id: number) =>
      call({ headers: authed, body: JSON.stringify({ notification_id: id }) });
    expect((await post(42)).status).toBe(200);
    expect((await post(43)).status).toBe(404);
  });

  it("turns a database failure into a 500 that leaves the row for the sweep", async () => {
    const store = memoryStore([notification()], [subscription("a")]);
    store.failures.update = true;
    const { call, row, lines } = http(store);
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    expect(lines.at(-1)).toMatchObject({ level: "error", msg: "notify.error" });
    expect(row()?.delivery_status).toBe("pending");
  });

  it("keeps secrets out of its own logs", async () => {
    const { call, lines } = http();
    await call({ headers: { "x-notify-secret": "wrong-wrong-wrong" } });
    expect(JSON.stringify(lines)).not.toContain("wrong-wrong-wrong");
    expect(JSON.stringify(lines)).not.toContain("s3cret");
  });
});
