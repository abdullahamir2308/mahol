import { createHash } from "node:crypto";
import { EMAIL_OTP_LENGTH } from "@mahol/core";
import { SIGNUP_HOOK_MESSAGES } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import {
  CODE_LENGTH,
  createSendEmailHandler,
  TIMEOUTS_MS,
  type EmailDecision,
  type SendEmailDeps,
} from "../../../../supabase/functions/send-email/handler.ts";
import { renderCodeEmail } from "../../../../supabase/functions/send-email/message.ts";
import {
  selectProvider,
  type EmailMessage,
  type EmailProvider,
  type SendResult,
} from "../../../../supabase/functions/send-email/provider.ts";
import { createEmailAllowanceStore } from "../../../../supabase/functions/send-email/store.ts";
import { captureLogs } from "../notify/fixtures";
import { hookRequest, OTHER_SECRET, SECRET } from "../send-sms/fixtures";

const EMAIL = "sana.khan@gmail.com";
const CODE = "95753821";
const PERMIT = "p".repeat(43);
const PERMIT_HASH = createHash("sha256").update(PERMIT).digest("hex");
const event = (data: object = {}, user: object = {}) => ({
  user: { id: "d74ba142-6e58-4191-986f-409f00c03de9", email: EMAIL, ...user },
  email_data: {
    token: CODE,
    token_hash: "hash",
    email_action_type: "magiclink",
    redirect_to: `https://mahol.example/?permit=${PERMIT}`,
    ...data,
  },
});
const OK: EmailDecision = { allowed: true, replayed: false, reason: "ok", locale: "ur" };

function setup(
  overrides: Partial<SendEmailDeps> = {},
  { decision = OK, result = { ok: true } as SendResult } = {},
) {
  const messages: EmailMessage[] = [];
  const provider: EmailProvider = {
    name: "fake",
    send: vi.fn(async (message) => {
      messages.push(message);
      return result;
    }),
  };
  const { log, lines } = captureLogs();
  const consume = vi.fn(async () => decision);
  const giveBack = vi.fn(async () => {});
  const handle = createSendEmailHandler({
    secret: SECRET,
    provider,
    store: { consume, giveBack },
    log,
    ...overrides,
  });
  return { handle, messages, consume, giveBack, logs: () => JSON.stringify(lines) };
}

async function expectRefusal(response: Response, httpCode: number, reason: string) {
  expect(response.status).toBe(200);
  expect(response.headers.get("retry-after")).toBeNull();
  expect(await response.json()).toEqual({
    error: { http_code: httpCode, message: `email_refused: ${reason}` },
  });
}

describe("who may call (the contract in docs/runbooks/deploy.md)", () => {
  it.each([
    ["unsigned", () => new Request("https://x.test", { method: "POST", body: "{}" })],
    ["signed with another secret", () => hookRequest(event(), { secret: OTHER_SECRET })],
    ["too old", () => hookRequest(event(), { at: Date.now() - 10 * 60_000 })],
  ])("%s: 401, exactly, and nothing else happens", async (_label, request) => {
    const { handle, consume, messages } = setup();
    const response = await handle(await request());
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('{"error":"unauthorized"}');
    expect(consume).not.toHaveBeenCalled();
    expect(messages).toEqual([]);
  });

  it.each([undefined, "", "whsec_short"])(
    "no usable secret (%j): 500 not_configured",
    async (secret) => {
      const response = await setup({ secret }).handle(await hookRequest(event()));
      expect(response.status).toBe(500);
      expect(await response.text()).toBe('{"error":"not_configured"}');
    },
  );
});

describe("what is sent", () => {
  it("an announced code, once, in the language of the page; the log names neither address nor code", async () => {
    const { handle, messages, consume, logs, giveBack } = setup();
    const response = await handle(await hookRequest(event(), { id: "msg_7" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(messages).toEqual([{ to: EMAIL, ...renderCodeEmail(CODE, "ur") }]);
    expect(consume).toHaveBeenCalledWith(
      {
        user: event().user,
        action: "magiclink",
        webhookId: "msg_7",
        sender: "fake",
        permitHash: PERMIT_HASH,
      },
      expect.any(AbortSignal),
    );
    expect(giveBack).not.toHaveBeenCalled();
    for (const secret of [EMAIL, "sana", CODE, "hash", PERMIT, PERMIT_HASH]) {
      expect(logs()).not.toContain(secret);
    }
    expect(JSON.stringify(messages)).not.toContain(PERMIT);
  });

  it.each([
    ["another permit", "https://mahol.example/?permit=short"],
    ["none", "https://mahol.example/"],
    ["no address", "/?permit=x"],
    ["nothing", undefined],
  ])("%s: the database hears that there is none", async (_label, redirect_to) => {
    const { handle, consume } = setup(
      {},
      { decision: { ...OK, allowed: false, reason: "no_allowance" } },
    );
    await expectRefusal(
      await handle(await hookRequest(event({ redirect_to }))),
      403,
      "no_allowance",
    );
    expect(consume).toHaveBeenCalledWith(
      expect.objectContaining({ permitHash: null }),
      expect.any(AbortSignal),
    );
  });

  it("the code has the length the page asks for", () => {
    expect(CODE_LENGTH).toBe(EMAIL_OTP_LENGTH);
  });

  it("nothing that nobody announced, with the words the sign-up gate uses too", async () => {
    const { handle, messages } = setup(
      {},
      { decision: { ...OK, allowed: false, reason: "no_allowance" } },
    );
    await expectRefusal(await handle(await hookRequest(event())), 403, "no_allowance");
    expect(SIGNUP_HOOK_MESSAGES.emailRefused).toBe("email_refused: no_allowance");
    expect(messages).toEqual([]);
  });

  it("nothing twice for a repeated delivery", async () => {
    const { handle, messages } = setup({}, { decision: { ...OK, replayed: true } });
    expect(await (await handle(await hookRequest(event()))).json()).toEqual({});
    expect(messages).toEqual([]);
  });

  it("nothing when the database can't say, in time or at all; the log has no address", async () => {
    for (const consume of [
      async () => {
        throw new Error("consume_email_send_allowance failed: 57014");
      },
      () => new Promise<never>(() => {}),
    ]) {
      const { handle, messages, logs } = setup({
        store: { consume, giveBack: async () => {} },
        timeouts: { database: 20, provider: 20, giveBack: 20 },
      });
      await expectRefusal(await handle(await hookRequest(event())), 500, "unavailable");
      expect(messages).toEqual([]);
      expect(logs()).not.toContain("sana");
    }
  });

  it("nothing for a code the page couldn't take (not eight digits), and the place is given back", async () => {
    const { handle, messages, giveBack } = setup();
    await expectRefusal(
      await handle(await hookRequest(event({ token: "123456" }))),
      500,
      "provider_wrong_code_length",
    );
    expect(messages).toEqual([]);
    expect(giveBack).toHaveBeenCalledOnce();
  });

  it.each(["x", "[]", '{"user":{}}'])("a body that isn't an event (%s)", async (body) => {
    await expectRefusal(await setup().handle(await hookRequest(body)), 500, "invalid_event");
  });
});

describe("when the sender refuses", () => {
  it.each([
    ["daily_limit", 429, "daily_limit", "daily_limit"],
    ["monthly_limit", 429, "monthly_limit", "monthly_limit"],
    ["rejected", 500, "provider_rejected", "not_sent"],
    ["unavailable", 500, "provider_unavailable", "not_sent"],
    ["disabled", 500, "provider_disabled", "not_sent"],
  ] as const)(
    "%s: HTTP %i for the caller; the place is given back",
    async (reason, code, message, back) => {
      const { handle, giveBack } = setup({}, { result: { ok: false, reason } });
      await expectRefusal(await handle(await hookRequest(event(), { id: "msg_9" })), code, message);
      expect(giveBack).toHaveBeenCalledExactlyOnceWith("msg_9", back, expect.any(AbortSignal));
    },
  );

  it("a timeout keeps the place: the message may still arrive", async () => {
    const { handle, giveBack } = setup({
      provider: { name: "slow", send: () => new Promise(() => {}) },
      timeouts: { database: 50, provider: 20, giveBack: 20 },
    });
    await expectRefusal(await handle(await hookRequest(event())), 500, "provider_unavailable");
    expect(giveBack).not.toHaveBeenCalled();
  });

  it("an error of the sender never reaches the log or the caller", async () => {
    const { handle, logs } = setup({
      provider: {
        name: "bad",
        send: async () => {
          throw new Error(`cannot send ${CODE} to ${EMAIL}`);
        },
      },
    });
    await expectRefusal(await handle(await hookRequest(event())), 500, "provider_unavailable");
    expect(logs()).not.toMatch(/sana|957538/);
  });

  it("stays inside the 5 seconds Auth gives a hook", () => {
    expect(TIMEOUTS_MS.database + TIMEOUTS_MS.provider + TIMEOUTS_MS.giveBack).toBeLessThan(5_000);
  });
});

describe("senders", () => {
  const env = {
    name: "resend",
    from: "codes@mahol.test",
    resendApiKey: "re_fake",
    brevoApiKey: "brevo_fake",
    supabaseUrl: "https://abc.supabase.co",
  };
  const answer = (status: number, body: unknown = {}) =>
    vi.fn(
      async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status }),
    );
  const pick = (over: Partial<typeof env> & object, fetchImpl: typeof fetch = answer(200)) => {
    const selected = selectProvider({ ...env, ...over }, fetchImpl);
    if (!("provider" in selected)) throw new Error(selected.problem);
    return selected.provider;
  };
  const send = (provider: EmailProvider) =>
    provider.send(
      { to: EMAIL, ...renderCodeEmail(CODE, "en") },
      { signal: new AbortController().signal, idempotencyKey: "msg_1" },
    );

  it("Resend: one recipient, our name, the webhook's id against doubles", async () => {
    const fetchImpl = answer(200, { id: "1" });
    expect(await send(pick({}, fetchImpl))).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.headers).toMatchObject({
      authorization: "Bearer re_fake",
      "idempotency-key": "msg_1",
    });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: "Mahol <codes@mahol.test>",
      to: [EMAIL],
      subject: `${CODE} is your Mahol code`,
    });
  });

  it.each([
    ["resend", 429, { name: "daily_quota_exceeded" }, "daily_limit"],
    ["resend", 429, { name: "monthly_quota_exceeded" }, "monthly_limit"],
    ["resend", 429, { name: "rate_limit_exceeded" }, "unavailable"],
    ["resend", 422, { name: "validation_error" }, "rejected"],
    ["resend", 500, "<html>", "unavailable"],
    ["brevo", 402, { code: "not_enough_credits" }, "daily_limit"],
    ["brevo", 401, { code: "unauthorized" }, "rejected"],
  ])("%s answering %i %j means %s", async (name, status, body, reason) => {
    expect(await send(pick({ name }, answer(status, body)))).toEqual({ ok: false, reason });
  });

  it("Brevo is a setting: the same message, its own shape", async () => {
    const fetchImpl = answer(201);
    expect(await send(pick({ name: "brevo" }, fetchImpl))).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      sender: { name: "Mahol", email: "codes@mahol.test" },
      to: [{ email: EMAIL }],
    });
  });

  it("the local mailbox works on the local stack only", async () => {
    const fetchImpl = answer(200);
    await send(pick({ name: "test", supabaseUrl: "http://kong:8000" }, fetchImpl));
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://inbucket:8025/api/v1/send");
    expect(selectProvider({ ...env, name: "test" })).toHaveProperty("problem");
  });

  it.each([
    [{ name: undefined }, "EMAIL_PROVIDER is not set"],
    [{ name: "sendgrid" }, "EMAIL_PROVIDER is not a known adapter"],
    [{ resendApiKey: undefined }, "RESEND_API_KEY is not set"],
    [{ from: undefined }, "EMAIL_FROM must be an address only"],
    [{ from: "Mahol <a@b.pk>" }, "EMAIL_FROM must be an address only"],
    [{ from: "a@b.pk, c@d.pk" }, "EMAIL_FROM must be an address only"],
  ])("refuses %j", (over, problem) => {
    expect(selectProvider({ ...env, ...over })).toEqual({ problem });
  });

  it("without a usable sender every announced code is refused", async () => {
    const { handle, consume } = setup({ provider: null, problem: "EMAIL_PROVIDER is not set" });
    await expectRefusal(await handle(await hookRequest(event())), 500, "not_configured");
    expect(consume).not.toHaveBeenCalled();
  });
});

describe("the e-mail", () => {
  it.each(["en", "ur"] as const)(
    "%s: our name, the code, the warning, no link and no image",
    (locale) => {
      const { subject, text, html } = renderCodeEmail(CODE, locale);
      const name = locale === "ur" ? "ماحول" : "Mahol";
      for (const part of [subject, text, html]) {
        // Two groups by spacing only: copied, it is one number.
        expect(part.replace(/<\/?span[^>]*>/g, "")).toContain(CODE);
        expect(part).toContain(name);
        expect(part).not.toMatch(/https?:|<a |<img|\{\w+\}/);
      }
      expect(html).toContain(`dir="${locale === "ur" ? "rtl" : "ltr"}"`);
      expect(html).toContain('<p dir="ltr"');
    },
  );
});

describe("createEmailAllowanceStore", () => {
  const client = (data: unknown, error: { message: string; code?: string } | null = null) => {
    const rpc = vi.fn(() => ({ abortSignal: async () => ({ data, error }) }));
    return { rpc };
  };
  const ask = {
    user: { email: EMAIL },
    action: "signup",
    webhookId: "m",
    sender: "resend",
    permitHash: "h",
  };
  const signal = new AbortController().signal;

  it("only a literal true, and only a literal 'not replayed', lets a message out", async () => {
    expect(await createEmailAllowanceStore(client(null)).consume(ask, signal)).toEqual({
      allowed: false,
      replayed: true,
      reason: "unavailable",
      locale: "en",
    });
    const real = client({ allowed: true, replayed: false, reason: "ok", locale: "ur" });
    expect(await createEmailAllowanceStore(real).consume(ask, signal)).toEqual(OK);
    expect(real.rpc).toHaveBeenCalledWith("consume_email_send_allowance", {
      p_user: { email: EMAIL },
      p_action: "signup",
      p_webhook_id: "m",
      p_sender: "resend",
      p_permit_hash: "h",
    });
  });

  it("throws the database's code, never its text", async () => {
    const store = createEmailAllowanceStore(
      client(null, { message: `dup ${EMAIL}`, code: "23505" }),
    );
    await expect(store.consume(ask, signal)).rejects.toThrow(
      "consume_email_send_allowance failed: 23505",
    );
  });
});
