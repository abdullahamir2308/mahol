import { describe, expect, it } from "vitest";
import {
  ageParts,
  computeSlaSummary,
  handlingTimeMs,
  reportAgeMs,
  reportSlaState,
  SLA_HOURS,
  type ReportTiming,
} from "./sla";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const H = 3_600_000;
const ago = (hours: number) => new Date(NOW - hours * H).toISOString();

const open = (hoursAgo: number): ReportTiming => ({
  status: "open",
  created_at: ago(hoursAgo),
  handled_at: null,
});
const handled = (
  filedHoursAgo: number,
  tookHours: number,
  status: "actioned" | "dismissed" = "actioned",
): ReportTiming => ({
  status,
  created_at: ago(filedHoursAgo),
  handled_at: new Date(NOW - filedHoursAgo * H + tookHours * H).toISOString(),
});

describe("SLA constants", () => {
  it("is 24 hours", () => expect(SLA_HOURS).toBe(24));
});

describe("reportAgeMs and handlingTimeMs", () => {
  it("measures the age and never goes negative", () => {
    expect(reportAgeMs(ago(2), NOW)).toBe(2 * H);
    expect(reportAgeMs(ago(-5), NOW)).toBe(0);
  });
  it("measures handling time only for handled reports", () => {
    expect(handlingTimeMs(open(3))).toBeNull();
    expect(handlingTimeMs(handled(30, 5))).toBe(5 * H);
    expect(handlingTimeMs({ status: "actioned", created_at: ago(5), handled_at: null })).toBeNull();
  });
});

describe("reportSlaState", () => {
  it("grades open reports by age: ok, due soon from 18 h, breached from 24 h", () => {
    expect(reportSlaState(open(1), NOW)).toBe("ok");
    expect(reportSlaState(open(17.9), NOW)).toBe("ok");
    expect(reportSlaState(open(18), NOW)).toBe("due_soon");
    expect(reportSlaState(open(23.99), NOW)).toBe("due_soon");
    expect(reportSlaState(open(24), NOW)).toBe("breached");
    expect(reportSlaState(open(100), NOW)).toBe("breached");
  });

  it("grades handled reports: met at 24 h or less, missed after", () => {
    expect(reportSlaState(handled(48, 1), NOW)).toBe("met");
    expect(reportSlaState(handled(48, 24), NOW)).toBe("met");
    expect(reportSlaState(handled(48, 24.01), NOW)).toBe("missed");
    expect(reportSlaState(handled(48, 30, "dismissed"), NOW)).toBe("missed");
  });
});

describe("ageParts", () => {
  it("splits a duration", () => {
    expect(ageParts(0)).toEqual({ days: 0, hours: 0, minutes: 0 });
    expect(ageParts(45 * 60_000)).toEqual({ days: 0, hours: 0, minutes: 45 });
    expect(ageParts(27 * H + 5 * 60_000)).toEqual({ days: 1, hours: 3, minutes: 5 });
    expect(ageParts(-5)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});

describe("computeSlaSummary", () => {
  it("is all zeros and null with no reports", () => {
    const summary = computeSlaSummary([], NOW);
    expect(summary).toEqual({
      openCount: 0,
      openOverSla: 0,
      oldestOpenAgeMs: null,
      windows: [
        { days: 7, filed: 0, withinSla: 0, outsideSla: 0, percentWithinSla: null },
        { days: 30, filed: 0, withinSla: 0, outsideSla: 0, percentWithinSla: null },
      ],
    });
  });

  it("counts open reports, those over the SLA and the oldest age", () => {
    const summary = computeSlaSummary([open(2), open(30), open(26), handled(10, 1)], NOW);
    expect(summary.openCount).toBe(3);
    expect(summary.openOverSla).toBe(2);
    expect(summary.oldestOpenAgeMs).toBe(30 * H);
  });

  it("computes the percentage handled within 24 h, per window", () => {
    const reports: ReportTiming[] = [
      handled(24, 2), // 1 day ago, met
      handled(48, 20), // met
      handled(72, 30), // missed
      handled(24 * 10, 3), // 10 days ago: 30-day window only, met
      handled(24 * 20, 40), // 20 days ago: 30-day window only, missed
      handled(24 * 40, 1), // outside both windows
      open(30), // breached: counts against the SLA
      open(5), // too young to judge
    ];
    const [w7, w30] = computeSlaSummary(reports, NOW).windows;
    expect(w7).toEqual({ days: 7, filed: 5, withinSla: 2, outsideSla: 2, percentWithinSla: 50 });
    expect(w30).toEqual({ days: 30, filed: 7, withinSla: 3, outsideSla: 3, percentWithinSla: 50 });
  });

  it("rounds to a whole percent and reaches 100", () => {
    const two = computeSlaSummary([handled(30, 1), handled(30, 1), handled(30, 40)], NOW)
      .windows[0];
    expect(two?.percentWithinSla).toBe(67);
    const all = computeSlaSummary([handled(30, 1), handled(40, 2)], NOW).windows[0];
    expect(all?.percentWithinSla).toBe(100);
  });

  it("gives no percentage while nothing is due yet", () => {
    const summary = computeSlaSummary([open(1), open(10)], NOW);
    expect(summary.windows[0]?.percentWithinSla).toBeNull();
    expect(summary.windows[0]?.filed).toBe(2);
  });

  it("accepts custom windows", () => {
    expect(computeSlaSummary([handled(30, 1)], NOW, [1, 2]).windows.map((w) => w.days)).toEqual([
      1, 2,
    ]);
  });
});
