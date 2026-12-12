import { describe, expect, it } from "vitest";
import {
  addDays,
  dayWindow,
  karachiDate,
  nextWeekWindow,
  presetWindow,
  upcomingWindow,
  weekdayOf,
  weekendWindow,
} from "./date-range";

// Karachi is UTC+5 all year. 2026-12-12 is a Saturday.
const iso = (d: Date | null) => d?.toISOString() ?? null;

describe("calendar helpers", () => {
  it("knows the weekday of a calendar date", () => {
    expect(weekdayOf("2026-12-12")).toBe(6); // Saturday
    expect(weekdayOf("2026-12-13")).toBe(0); // Sunday
    expect(weekdayOf("2026-12-14")).toBe(1); // Monday
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("uses the Karachi calendar day, not the UTC day", () => {
    expect(karachiDate(new Date("2026-12-12T18:59:59Z"))).toBe("2026-12-12"); // 23:59 PKT
    expect(karachiDate(new Date("2026-12-12T19:00:00Z"))).toBe("2026-12-13"); // 00:00 PKT next day
  });
});

describe("weekendWindow", () => {
  it("midweek: Friday 18:00 to Monday 00:00 (Karachi)", () => {
    const w = weekendWindow(new Date("2026-12-16T05:00:00Z")); // Wed 10:00 PKT
    expect(iso(w.from)).toBe("2026-12-18T13:00:00.000Z"); // Fri 18:00 PKT
    expect(iso(w.to)).toBe("2026-12-20T19:00:00.000Z"); // Mon 00:00 PKT
  });

  it("Friday before 18:00 still starts at 18:00", () => {
    const w = weekendWindow(new Date("2026-12-18T05:00:00Z")); // Fri 10:00 PKT
    expect(iso(w.from)).toBe("2026-12-18T13:00:00.000Z");
  });

  it("Friday evening: the weekend is under way, so it starts now", () => {
    const now = new Date("2026-12-18T15:30:00Z"); // Fri 20:30 PKT
    expect(iso(weekendWindow(now).from)).toBe(now.toISOString());
  });

  it("Saturday and Sunday keep the same end (the coming Monday)", () => {
    const sat = new Date("2026-12-12T10:00:00Z"); // Sat 15:00 PKT
    const sun = new Date("2026-12-13T18:30:00Z"); // Sun 23:30 PKT
    expect(iso(weekendWindow(sat).from)).toBe(sat.toISOString());
    expect(iso(weekendWindow(sat).to)).toBe("2026-12-13T19:00:00.000Z");
    expect(iso(weekendWindow(sun).from)).toBe(sun.toISOString());
    expect(iso(weekendWindow(sun).to)).toBe("2026-12-13T19:00:00.000Z");
  });

  it("just after midnight Karachi time on Sunday is still the same weekend", () => {
    const now = new Date("2026-12-12T20:00:00Z"); // Sun 01:00 PKT
    const w = weekendWindow(now);
    expect(iso(w.from)).toBe(now.toISOString());
    expect(iso(w.to)).toBe("2026-12-13T19:00:00.000Z");
  });

  it("Monday looks ahead to the next weekend", () => {
    const w = weekendWindow(new Date("2026-12-14T03:00:00Z")); // Mon 08:00 PKT
    expect(iso(w.from)).toBe("2026-12-18T13:00:00.000Z");
    expect(iso(w.to)).toBe("2026-12-20T19:00:00.000Z");
  });
});

describe("nextWeekWindow", () => {
  it("midweek: the Monday to Monday that follows this week", () => {
    const w = nextWeekWindow(new Date("2026-12-16T05:00:00Z")); // Wed
    expect(iso(w.from)).toBe("2026-12-20T19:00:00.000Z"); // Mon 21 Dec 00:00 PKT
    expect(iso(w.to)).toBe("2026-12-27T19:00:00.000Z"); // Mon 28 Dec 00:00 PKT
  });

  it("on a Monday it is the Monday a week later, not today", () => {
    const w = nextWeekWindow(new Date("2026-12-14T03:00:00Z")); // Mon 14 Dec 08:00 PKT
    expect(iso(w.from)).toBe("2026-12-20T19:00:00.000Z");
  });

  it("on Sunday it starts tomorrow", () => {
    const w = nextWeekWindow(new Date("2026-12-13T10:00:00Z")); // Sun 13 Dec 15:00 PKT
    expect(iso(w.from)).toBe("2026-12-13T19:00:00.000Z"); // Mon 14 Dec 00:00 PKT
    expect(iso(w.to)).toBe("2026-12-20T19:00:00.000Z");
  });

  it("is exactly seven days long", () => {
    for (const day of [14, 15, 16, 17, 18, 19, 20]) {
      const w = nextWeekWindow(new Date(Date.UTC(2026, 11, day, 6)));
      expect(w.to!.getTime() - w.from.getTime()).toBe(7 * 86_400_000);
    }
  });
});

describe("dayWindow", () => {
  const now = new Date("2026-12-12T10:00:00Z"); // Sat 15:00 PKT

  it("covers one Karachi calendar day", () => {
    const w = dayWindow("2026-12-20", now)!;
    expect(iso(w.from)).toBe("2026-12-19T19:00:00.000Z");
    expect(iso(w.to)).toBe("2026-12-20T19:00:00.000Z");
  });

  it("today starts from now (earlier plans have begun)", () => {
    const w = dayWindow("2026-12-12", now)!;
    expect(iso(w.from)).toBe(now.toISOString());
    expect(iso(w.to)).toBe("2026-12-12T19:00:00.000Z");
  });

  it("returns null for a day that is over and for impossible dates", () => {
    expect(dayWindow("2026-12-11", now)).toBeNull();
    expect(dayWindow("2026-02-31", now)).toBeNull();
    expect(dayWindow("nope", now)).toBeNull();
  });
});

describe("presetWindow / upcomingWindow", () => {
  const now = new Date("2026-12-16T05:00:00Z");
  it("dispatches to the right preset", () => {
    expect(presetWindow("weekend", now)).toEqual(weekendWindow(now));
    expect(presetWindow("next-week", now)).toEqual(nextWeekWindow(now));
  });
  it("any time = from now, open ended", () => {
    expect(upcomingWindow(now)).toEqual({ from: now, to: null });
  });
});
