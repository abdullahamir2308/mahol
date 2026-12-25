import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  count: vi.fn(),
  passes: vi.fn(),
}));

vi.mock("@/lib/auth-profile-enforce", () => ({ passesAccountGate: mocks.passes }));
vi.mock("@/lib/log", () => ({ withRequestContext: (_route: string, fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => mocks.user }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({}) }));
vi.mock("@/app/(shell)/notifications/_lib/load", () => ({ countUnread: mocks.count }));

const { GET } = await import("./route");
const request = () => new Request("http://localhost/api/notifications/unread");

beforeEach(() => {
  mocks.user = null;
  mocks.passes.mockReset().mockResolvedValue(true);
  mocks.count.mockReset().mockResolvedValue(5);
});

describe("GET /api/notifications/unread", () => {
  it("answers 0 for a logged-out visitor, without reading anything", async () => {
    const response = await GET(request());
    expect(await response.json()).toEqual({ count: 0 });
    expect(response.status).toBe(200);
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it("counts the signed-in person's own unread notifications", async () => {
    mocks.user = { id: "00000000-0000-4000-8000-000000000001" };
    const response = await GET(request());
    expect(await response.json()).toEqual({ count: 5 });
    expect(mocks.count).toHaveBeenCalledWith({}, "00000000-0000-4000-8000-000000000001");
  });

  it("answers 0 to someone the account gate holds back, without reading", async () => {
    mocks.user = { id: "00000000-0000-4000-8000-000000000001" };
    mocks.passes.mockResolvedValue(false);
    expect(await (await GET(request())).json()).toEqual({ count: 0 });
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it("never lets the badge grow past two digits", async () => {
    mocks.user = { id: "00000000-0000-4000-8000-000000000001" };
    mocks.count.mockResolvedValue(1234);
    expect(await (await GET(request())).json()).toEqual({ count: 99 });
  });

  it("is never cached: a stale badge would be wrong", async () => {
    mocks.user = { id: "00000000-0000-4000-8000-000000000001" };
    expect((await GET(request())).headers.get("cache-control")).toBe("no-store");
  });
});
