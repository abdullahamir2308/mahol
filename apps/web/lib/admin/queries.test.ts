import { describe, expect, it } from "vitest";
import { chained, chainClient, type FakeCall } from "./fake-client";
import {
  countPendingVerifications,
  loadAuditLog,
  loadReports,
  loadSlaSummary,
  loadVerifications,
} from "./queries";

const NOW = new Date("2026-12-20T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const USER = (id: string, first: string, role = "user", status = "active") => ({
  id,
  first_name: first,
  last_initial: "K",
  gender: "female",
  city_id: null,
  created_at: hoursAgo(500),
  deleted_at: null,
  is_verified_host: false,
  phone_last4: "1234",
  role,
  status,
});

describe("loadSlaSummary", () => {
  it("reads every page of open reports (PostgREST caps a response at 1000 rows)", async () => {
    const ranges: unknown[] = [];
    const { client } = chainClient((call) => {
      if (call.kind !== "from" || call.name !== "reports") return undefined;
      const status = chained(call, "eq");
      if (status?.[1] === "open") {
        const range = chained(call, "range") as [number, number];
        ranges.push(range);
        const size = range[0] === 0 ? 1000 : 5;
        return {
          data: Array.from({ length: size }, () => ({
            status: "open",
            created_at: hoursAgo(30),
            handled_at: null,
          })),
        };
      }
      return { data: [{ status: "actioned", created_at: hoursAgo(10), handled_at: hoursAgo(9) }] };
    });
    const summary = await loadSlaSummary(client, NOW);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(summary.openCount).toBe(1005);
    expect(summary.openOverSla).toBe(1005);
    expect(summary.windows.map((w) => w.days)).toEqual([7, 30]);
    expect(summary.windows[0]?.withinSla).toBe(1);
  });

  it("limits the handled reports to the last 30 days", async () => {
    let since: unknown;
    const { client } = chainClient((call) => {
      if (chained(call, "neq")) since = chained(call, "gte");
      return { data: [] };
    });
    await loadSlaSummary(client, NOW);
    expect(since).toEqual(["created_at", new Date(NOW.getTime() - 30 * 86_400_000).toISOString()]);
  });
});

describe("loadReports", () => {
  function setup(
    reports: unknown[],
    extra?: (call: FakeCall) => ReturnType<Parameters<typeof chainClient>[0]>,
  ) {
    return chainClient((call) => {
      const other = extra?.(call);
      if (other) return other;
      if (call.name === "list_reports") return { data: reports };
      if (call.name === "admin_search_users") {
        const ids = (call.args as { p_ids: string[] }).p_ids;
        return { data: ids.map((id) => USER(id, id === "u-target" ? "Tariq" : "Rida")) };
      }
      if (call.name === "admin_search_plans") {
        return {
          data: [
            {
              id: "plan-1",
              title: "Cricket",
              host_id: "u-host",
              host_first_name: "Hina",
              host_last_initial: "S",
              audience: "family",
              status: "published",
            },
          ],
        };
      }
      return { data: [] };
    });
  }
  const report = (over: Record<string, unknown>) => ({
    id: "r1",
    status: "open",
    reason: "spam",
    details: null,
    target_type: "user",
    target_id: "u-target",
    reporter_id: "u-reporter",
    created_at: hoursAgo(2),
    handled_at: null,
    handled_by: null,
    resolution_action: null,
    resolution_note: null,
    ...over,
  });

  it("lists the open queue oldest first, with names for people", async () => {
    const { client, calls } = setup([
      report({ id: "new", created_at: hoursAgo(1) }),
      report({ id: "old", created_at: hoursAgo(20) }),
    ]);
    const { items, hasMore } = await loadReports(client, "open");
    expect(items.map((r) => r.id)).toEqual(["old", "new"]);
    expect(hasMore).toBe(false);
    expect(items[0]?.reporter?.name).toBe("Rida K.");
    expect(items[0]?.offender?.name).toBe("Tariq K.");
    expect(calls.find((c) => c.name === "list_reports")?.args).toMatchObject({
      p_status: "open",
      p_limit: 200,
    });
  });

  it("pages handled reports, newest first, with a cursor", async () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      report({ id: `r${i}`, status: "actioned", handled_at: hoursAgo(1) }),
    );
    const { client, calls } = setup(rows);
    const { items, hasMore } = await loadReports(client, "actioned", "2026-12-19T00:00:00+00:00");
    expect(items).toHaveLength(50);
    expect(hasMore).toBe(true);
    expect(calls.find((c) => c.name === "list_reports")?.args).toEqual({
      p_status: "actioned",
      p_limit: 51,
      p_before: "2026-12-19T00:00:00+00:00",
    });
  });

  it("reads a reported message and points the offender at its sender", async () => {
    const { client } = setup(
      [report({ id: "m1", target_type: "message", target_id: "msg-1" })],
      (call) => {
        if (call.kind === "from" && call.name === "messages") {
          return {
            data: [
              {
                id: "msg-1",
                plan_id: "plan-1",
                sender_id: "u-target",
                body: "rude",
                hidden_at: null,
                flag_reason: null,
              },
            ],
          };
        }
        return undefined;
      },
    );
    const { items } = await loadReports(client, "open");
    expect(items[0]?.targetMessage).toMatchObject({
      body: "rude",
      hidden: false,
      senderId: "u-target",
    });
    expect(items[0]?.targetPlan?.title).toBe("Cricket");
    expect(items[0]?.offender?.name).toBe("Tariq K.");
  });

  it("a plan report's offender is the host; a system report has no reporter", async () => {
    const { client } = setup(
      [report({ target_type: "plan", target_id: "plan-1", reporter_id: null })],
      (call) =>
        call.name === "admin_search_users"
          ? { data: ((call.args as { p_ids: string[] }).p_ids ?? []).map((id) => USER(id, "Hina")) }
          : undefined,
    );
    const { items } = await loadReports(client, "open");
    expect(items[0]?.reporter).toBeNull();
    expect(items[0]?.offender?.id).toBe("u-host");
  });

  it("a rejected call becomes a typed database error", async () => {
    const { client } = chainClient(() => ({ error: { message: "forbidden", code: "42501" } }));
    await expect(loadReports(client, "open")).rejects.toMatchObject({ message: "forbidden" });
  });
});

describe("loadAuditLog", () => {
  const row = (id: string, createdAt: string) => ({
    id,
    actor_id: "u-mod",
    action: "report.warn",
    target_type: "report",
    target_id: "t",
    metadata: { note: "x" },
    created_at: createdAt,
  });
  const handler = (rows: unknown[]) => (call: FakeCall) =>
    call.name === "audit_log"
      ? { data: rows }
      : call.name === "admin_search_users"
        ? { data: [USER("u-mod", "Mona", "moderator")] }
        : undefined;

  it("filters by group and continues from a (created_at, id) cursor", async () => {
    const { client, calls } = chainClient(handler([row("a", hoursAgo(1))]));
    await loadAuditLog(client, {
      group: "plan",
      before: { createdAt: "2026-12-20T10:00:00+00:00", id: "id-9" },
    });
    const call = calls.find((c) => c.name === "audit_log")!;
    expect(chained(call, "like")).toEqual(["action", "plan.%"]);
    expect(chained(call, "or")).toEqual([
      "created_at.lt.2026-12-20T10:00:00+00:00,and(created_at.eq.2026-12-20T10:00:00+00:00,id.lt.id-9)",
    ]);
    expect(chained(call, "limit")).toEqual([51]);
  });

  it("says whether there are more rows and names the actor", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => row(`id-${i}`, hoursAgo(i)));
    const { client } = chainClient(handler(rows));
    const result = await loadAuditLog(client, {});
    expect(result.items).toHaveLength(50);
    expect(result.hasMore).toBe(true);
    expect(result.items[0]?.actor?.name).toBe("Mona K.");
    expect(result.items[0]?.metadata).toEqual({ note: "x" });
  });
});

describe("loadVerifications", () => {
  const verification = (over: Record<string, unknown>) => ({
    id: "v1",
    user_id: "u1",
    status: "pending",
    cnic_front_path: "u1/aaaaaaaa-front.jpg",
    cnic_back_path: "u1/aaaaaaaa-back.jpg",
    selfie_path: "u1/aaaaaaaa-selfie.jpg",
    reviewed_by: null,
    reviewed_at: null,
    reject_reason: null,
    files_purged_at: null,
    created_at: hoursAgo(1),
    ...over,
  });
  const base = (rows: unknown[]) => (call: FakeCall) => {
    if (call.name === "host_verifications") return { data: rows };
    if (call.name === "admin_search_users") return { data: [USER("u1", "Rabia")] };
    if (call.kind === "storage") {
      const { paths } = call.args as { paths: string[] };
      return {
        data: paths.map((p) => ({
          error: null,
          path: p,
          signedUrl: `https://files.test/${p}?token=t`,
        })),
      };
    }
    return undefined;
  };

  it("signs the three photos of a pending request for five minutes, per view", async () => {
    const { client, calls } = chainClient(base([verification({})]));
    const [item] = await loadVerifications(client, "pending");
    const signing = calls.find((c) => c.kind === "storage")!;
    expect(signing.name).toBe("host-verifications");
    expect(signing.args).toEqual({
      paths: ["u1/aaaaaaaa-front.jpg", "u1/aaaaaaaa-back.jpg", "u1/aaaaaaaa-selfie.jpg"],
      ttl: 300,
    });
    expect(item?.previews?.front).toBe("https://files.test/u1/aaaaaaaa-front.jpg?token=t");
    expect(item?.applicant?.name).toBe("Rabia K.");
  });

  it("never signs for decided or purged requests", async () => {
    const decided = chainClient(
      base([verification({ status: "approved", reviewed_at: hoursAgo(0.5) })]),
    );
    expect((await loadVerifications(decided.client, "approved"))[0]?.previews).toBeNull();
    const purged = chainClient(
      base([verification({ files_purged_at: hoursAgo(1), cnic_front_path: null })]),
    );
    const [item] = await loadVerifications(purged.client, "pending");
    expect(item?.previews).toBeNull();
    expect(item?.filesPurged).toBe(true);
    expect([...decided.calls, ...purged.calls].some((c) => c.kind === "storage")).toBe(false);
  });

  it("shows a photo that could not be signed as unavailable, not as a broken link", async () => {
    const { client } = chainClient((call) =>
      call.kind === "storage"
        ? {
            data: [
              { error: "not found", signedUrl: null },
              { error: null, signedUrl: "https://x/b" },
              { error: null, signedUrl: "https://x/c" },
            ],
          }
        : base([verification({})])(call),
    );
    const [item] = await loadVerifications(client, "pending");
    expect(item?.previews).toEqual({ front: null, back: "https://x/b", selfie: "https://x/c" });
  });

  it("counts the pending requests", async () => {
    const { client, calls } = chainClient(() => ({ count: 7 }));
    expect(await countPendingVerifications(client)).toBe(7);
    expect(chained(calls[0]!, "eq")).toEqual(["status", "pending"]);
  });
});
