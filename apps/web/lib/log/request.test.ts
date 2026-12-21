import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({ setTag: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ getIsolationScope: () => scope }));

import { getRequestId, REQUEST_ID_HEADER, resolveRequestId } from "./context";
import { setLogSink } from "./logger";
import { withActionContext, withRequestContext } from "./request";

let lines: Record<string, unknown>[];
let restore: () => void;

beforeEach(() => {
  lines = [];
  restore = setLogSink((_level, line) => lines.push(JSON.parse(line) as Record<string, unknown>));
});
afterEach(() => restore());

const request = (headers: Record<string, string> = {}, method = "GET") =>
  new Request("https://mahol.test/api/x", { method, headers });

describe("resolveRequestId", () => {
  it("keeps a well-formed incoming id", () => {
    expect(resolveRequestId("abc-12345678")).toBe("abc-12345678");
  });

  it.each([
    undefined,
    null,
    "",
    "short",
    "has space in it 123",
    'quote"123456789',
    "a".repeat(129),
  ])("makes a new id for %j", (incoming) => {
    const id = resolveRequestId(incoming);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("never accepts a value that could forge a log line", () => {
    expect(resolveRequestId('x","level":"error')).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("withRequestContext", () => {
  it("passes the incoming x-request-id to log lines, the Sentry scope and the response", async () => {
    const handler = withRequestContext("/api/x", async () => {
      expect(getRequestId()).toBe("req-from-edge-1");
      return Response.json({ ok: true });
    });
    const response = await handler(request({ [REQUEST_ID_HEADER]: "req-from-edge-1" }));

    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-from-edge-1");
    expect(scope.setTag).toHaveBeenCalledWith("request_id", "req-from-edge-1");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "info",
      msg: "request",
      request_id: "req-from-edge-1",
      route: "/api/x",
      method: "GET",
      status: 200,
    });
    expect(typeof lines[0]!.duration_ms).toBe("number");
  });

  it("generates an id when none arrives, and the id is not visible outside the request", async () => {
    const response = await withRequestContext("/api/x", () => new Response("hi"))(request());
    expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(/^[0-9a-f-]{36}$/);
    expect(getRequestId()).toBeUndefined();
  });

  it("logs at error level for 5xx responses", async () => {
    await withRequestContext("/api/x", () => new Response("no", { status: 503 }))(request());
    expect(lines[0]).toMatchObject({ level: "error", msg: "request failed", status: 503 });
  });

  it("logs and re-throws handler errors so Next.js and Sentry still see them", async () => {
    const failure = new Error("handler failed for ali@example.com");
    const handler = withRequestContext("/api/x", () => {
      throw failure;
    });
    await expect(handler(request({ [REQUEST_ID_HEADER]: "req-throws-0001" }))).rejects.toBe(
      failure,
    );
    expect(lines[0]).toMatchObject({
      level: "error",
      msg: "request threw",
      request_id: "req-throws-0001",
    });
    expect(JSON.stringify(lines[0])).not.toContain("ali@example.com");
  });

  it("copes with responses whose headers are immutable", async () => {
    const handler = withRequestContext("/api/x", () =>
      Response.redirect("https://mahol.test/", 302),
    );
    const response = await handler(request({ [REQUEST_ID_HEADER]: "req-redirect-01" }));
    expect(response.status).toBe(302);
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("req-redirect-01");
  });

  it("still works when Sentry has no scope (not initialised)", async () => {
    scope.setTag.mockImplementationOnce(() => {
      throw new Error("no scope");
    });
    const response = await withRequestContext("/api/x", () => new Response("ok"))(request());
    expect(response.status).toBe(200);
  });

  it("forwards extra handler arguments such as route params", async () => {
    const handler = withRequestContext(
      "/api/p/[id]",
      async (_request: Request, context: { params: Promise<{ id: string }> }) =>
        Response.json(await context.params),
    );
    const response = await handler(request(), { params: Promise.resolve({ id: "p1" }) });
    expect(await response.json()).toEqual({ id: "p1" });
  });
});

describe("withActionContext", () => {
  it("gives the action a request id, logs one line and returns the result", async () => {
    const action = withActionContext("createPlan", async (title: string) => {
      expect(getRequestId()).toMatch(/^[0-9a-f-]{36}$/);
      return `created ${title}`;
    });
    await expect(action("hike")).resolves.toBe("created hike");
    expect(lines[0]).toMatchObject({ level: "info", msg: "action", route: "action:createPlan" });
  });

  it("logs and re-throws failures", async () => {
    const action = withActionContext("createPlan", async () => {
      throw new Error("nope");
    });
    await expect(action()).rejects.toThrow("nope");
    expect(lines[0]).toMatchObject({ level: "error", msg: "action threw" });
  });

  it("passes redirect() through without logging it as an error", async () => {
    const action = withActionContext("deleteAccount", async () => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/x;307;" });
    });
    await expect(action()).rejects.toThrow("NEXT_REDIRECT");
    expect(lines[0]).toMatchObject({ level: "info", msg: "action", outcome: "redirect" });
  });
});
