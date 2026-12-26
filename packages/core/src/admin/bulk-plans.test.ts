import { describe, expect, it } from "vitest";
import { parseBulkCsv, type BulkRawRow } from "./bulk-columns";
import {
  hostEmailsOf,
  hostPhonesOf,
  normalizeHostPhone,
  parseSheetInstant,
  validateBulkRow,
  validateBulkRows,
  type BulkContext,
  type BulkHost,
} from "./bulk-plans";

const NOW = Date.parse("2026-12-20T08:00:00.000Z"); // 13:00 in Karachi
const WOMAN: BulkHost = {
  id: "11111111-1111-4111-8111-111111111111",
  firstName: "Ayesha",
  lastInitial: "K",
  gender: "female",
  nameHidden: false,
  phoneLast4: "1111",
  emailHint: null,
};
// A woman who hides from men, as a man sees her: no name, no gender, only the last 4 digits.
const HIDDEN: BulkHost = {
  id: "33333333-3333-4333-8333-333333333333",
  firstName: null,
  lastInitial: null,
  gender: null,
  nameHidden: true,
  phoneLast4: "3333",
  emailHint: null,
};
const MAN: BulkHost = {
  id: "22222222-2222-4222-8222-222222222222",
  firstName: "Bilal",
  lastInitial: "R",
  gender: "male",
  nameHidden: false,
  phoneLast4: "2222",
  emailHint: null,
};

const NO_PHONE: BulkHost = {
  id: "44444444-4444-4444-8444-444444444444",
  firstName: "Sara",
  lastInitial: "M",
  gender: "female",
  nameHidden: false,
  phoneLast4: null,
  emailHint: "s***a@gmail.com",
};

const ctx: BulkContext = {
  now: NOW,
  cities: new Map([
    ["lahore", { id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d41", slug: "lahore" }],
    ["karachi", { id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d42", slug: "karachi" }],
  ]),
  categories: new Map([
    ["sports", { id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d51", slug: "sports" }],
    ["womens-circles", { id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d52", slug: "womens-circles" }],
  ]),
  hostsByPhone: new Map([
    ["923001111111", WOMAN],
    ["923002222222", MAN],
    ["923003333333", HIDDEN],
  ]),
  hostsByEmail: new Map([["sara@gmail.com", NO_PHONE]]),
};

function row(over: Partial<Record<string, string>> = {}, n = 2): BulkRawRow {
  return {
    row: n,
    values: {
      host: "+923001111111",
      city: "lahore",
      category: "sports",
      title: "Sunday cricket",
      starts_at: "2026-12-26 07:00",
      ends_at: "",
      area: "Gulberg",
      meeting_point: "Gate 2",
      maps_url: "",
      capacity: "10",
      cost_pkr: "",
      cost_note: "",
      audience: "family",
      join_mode: "",
      skill_level: "",
      description: "",
      ...over,
    },
  };
}

const codes = (result: ReturnType<typeof validateBulkRow>) =>
  result.ok ? [] : result.errors.map((e) => `${e.column}:${e.code}`);

describe("normalizeHostPhone", () => {
  it("accepts the usual ways to write a Pakistani mobile", () => {
    for (const value of [
      "+923001234567",
      "923001234567",
      "03001234567",
      "0300-1234567",
      "0300 123 4567",
      "3001234567",
      "+92 (300) 123-4567",
    ]) {
      expect(normalizeHostPhone(value), value).toBe("923001234567");
    }
  });
  it("refuses everything else", () => {
    for (const value of [
      "",
      "abc",
      "+441234567890",
      "0211234567",
      "+92300123456",
      "92300123456789",
      "+9230012345a7",
    ]) {
      expect(normalizeHostPhone(value), value).toBeNull();
    }
  });
});

describe("parseSheetInstant", () => {
  it("reads Karachi wall time and explicit offsets", () => {
    expect(parseSheetInstant("2026-12-26 07:00")).toBe("2026-12-26T02:00:00.000Z");
    expect(parseSheetInstant("2026-12-26T07:00")).toBe("2026-12-26T02:00:00.000Z");
    expect(parseSheetInstant("2026-12-26 7:05")).toBe("2026-12-26T02:05:00.000Z");
    expect(parseSheetInstant("2026-12-26T07:00:00+05:00")).toBe("2026-12-26T02:00:00.000Z");
    expect(parseSheetInstant("2026-12-26T02:00Z")).toBe("2026-12-26T02:00:00.000Z");
  });
  it("refuses things that are not real dates and times", () => {
    for (const value of [
      "",
      "tomorrow",
      "26/12/2026 07:00",
      "2026-02-31 10:00",
      "2026-13-01 10:00",
      "2026-12-26 24:00",
      "2026-12-26 07:60",
      "2026-12-26",
    ]) {
      expect(parseSheetInstant(value), value).toBeNull();
    }
  });
});

describe("validateBulkRow: a good row", () => {
  it("passes and is normalised", () => {
    const result = validateBulkRow(
      row({
        title: "  Sunday   cricket ",
        cost_pkr: "1,500",
        audience: "FAMILY",
        join_mode: "Open",
      }),
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.host.id).toBe(WOMAN.id);
    expect(result.plan).toMatchObject({
      hostId: WOMAN.id,
      title: "Sunday cricket",
      startsAt: "2026-12-26T02:00:00.000Z",
      endsAt: null,
      capacity: 10,
      costPerPersonPkr: 1500,
      audience: "family",
      joinMode: "open",
      skillLevel: "any",
      areaName: "Gulberg",
      meetingPoint: "Gate 2",
      description: null,
    });
  });

  it("defaults the join mode to approval and the cost to free", () => {
    const result = validateBulkRow(row(), ctx);
    expect(result.ok && result.plan.joinMode).toBe("approval");
    expect(result.ok && result.plan.costPerPersonPkr).toBe(0);
  });

  it("applies the audience rules to the HOST, not to whoever uploads", () => {
    expect(validateBulkRow(row({ audience: "women_only" }), ctx).ok).toBe(true); // a woman host
    expect(codes(validateBulkRow(row({ audience: "men_only" }), ctx))).toEqual([
      "audience:audience_not_allowed",
    ]);
    expect(validateBulkRow(row({ host: "03002222222", audience: "men_only" }), ctx).ok).toBe(true);
    expect(
      codes(validateBulkRow(row({ host: "03002222222", audience: "women_only" }), ctx)),
    ).toEqual(["audience:audience_not_allowed"]);
    expect(validateBulkRow(row({ audience: "women" }), ctx).ok).toBe(true); // alias
  });

  it("accepts only family plans for a host whose gender is hidden (the database decides the rest)", () => {
    const result = validateBulkRow(row({ host: "03003333333", audience: "family" }), ctx);
    expect(result.ok).toBe(true);
    expect(result.ok && result.host).toEqual(HIDDEN);
    for (const audience of ["women_only", "men_only"]) {
      expect(codes(validateBulkRow(row({ host: "03003333333", audience }), ctx))).toEqual([
        "audience:audience_not_allowed",
      ]);
    }
    // No audience is still "required", not "not allowed".
    expect(codes(validateBulkRow(row({ host: "03003333333", audience: "" }), ctx))).toEqual([
      "audience:audience_required",
    ]);
  });

  it("keeps Women's circles women-only and for women hosts", () => {
    expect(
      validateBulkRow(row({ category: "womens-circles", audience: "women_only" }), ctx).ok,
    ).toBe(true);
    expect(
      codes(validateBulkRow(row({ category: "womens-circles", audience: "family" }), ctx)),
    ).toEqual(["audience:audience_must_be_women_only"]);
    expect(
      codes(
        validateBulkRow(
          row({ category: "womens-circles", audience: "women_only", host: "03002222222" }),
          ctx,
        ),
      ),
    ).toEqual(["category:category_women_only_host", "audience:audience_not_allowed"]);
  });

  it("flags a plan that ends on a later day as multi-day", () => {
    const result = validateBulkRow(
      row({ starts_at: "2026-12-26 07:00", ends_at: "2026-12-28 18:00" }),
      ctx,
    );
    expect(result.ok && result.plan.endsAt).toBe("2026-12-28T13:00:00.000Z");
  });
});

describe("validateBulkRow: bad rows say which column and why", () => {
  it("requires and resolves the host", () => {
    expect(codes(validateBulkRow(row({ host: "" }), ctx))).toEqual(["host:host_required"]);
    expect(codes(validateBulkRow(row({ host: "hello" }), ctx))).toEqual(["host:host_invalid"]);
    expect(codes(validateBulkRow(row({ host: "03009999999" }), ctx))).toEqual([
      "host:host_not_found",
    ]);
  });

  it("does not pile audience errors on top of an unknown host", () => {
    expect(
      codes(validateBulkRow(row({ host: "03009999999", audience: "women_only" }), ctx)),
    ).toEqual(["host:host_not_found"]);
  });

  it("knows only live cities and categories", () => {
    expect(codes(validateBulkRow(row({ city: "" }), ctx))).toEqual(["city:city_required"]);
    expect(codes(validateBulkRow(row({ city: "atlantis" }), ctx))).toEqual(["city:city_unknown"]);
    expect(codes(validateBulkRow(row({ category: "" }), ctx))).toEqual([
      "category:category_required",
    ]);
    expect(codes(validateBulkRow(row({ category: "knitting" }), ctx))).toEqual([
      "category:category_unknown",
    ]);
    expect(validateBulkRow(row({ city: "LAHORE", category: " Sports" }), ctx).ok).toBe(true);
  });

  it("applies the create-form rules", () => {
    expect(codes(validateBulkRow(row({ title: "ab" }), ctx))).toEqual(["title:title_too_short"]);
    expect(codes(validateBulkRow(row({ title: "" }), ctx))).toEqual(["title:title_required"]);
    expect(codes(validateBulkRow(row({ title: "x".repeat(81) }), ctx))).toEqual([
      "title:title_too_long",
    ]);
    expect(codes(validateBulkRow(row({ starts_at: "" }), ctx))).toEqual([
      "starts_at:starts_required",
    ]);
    expect(codes(validateBulkRow(row({ starts_at: "next friday" }), ctx))).toEqual([
      "starts_at:starts_invalid",
    ]);
    expect(codes(validateBulkRow(row({ starts_at: "2026-12-19 10:00" }), ctx))).toEqual([
      "starts_at:starts_in_past",
    ]);
    expect(codes(validateBulkRow(row({ ends_at: "2026-12-26 06:00" }), ctx))).toEqual([
      "ends_at:ends_before_start",
    ]);
    expect(codes(validateBulkRow(row({ ends_at: "soon" }), ctx))).toEqual(["ends_at:ends_invalid"]);
    expect(codes(validateBulkRow(row({ area: "" }), ctx))).toEqual(["area:area_required"]);
    expect(codes(validateBulkRow(row({ meeting_point: "" }), ctx))).toEqual([
      "meeting_point:meeting_point_required",
    ]);
    expect(codes(validateBulkRow(row({ maps_url: "http://x.test" }), ctx))).toEqual([
      "maps_url:maps_url_invalid",
    ]);
    expect(codes(validateBulkRow(row({ capacity: "" }), ctx))).toEqual([
      "capacity:capacity_invalid",
    ]);
    expect(codes(validateBulkRow(row({ capacity: "ten" }), ctx))).toEqual([
      "capacity:capacity_invalid",
    ]);
    expect(codes(validateBulkRow(row({ capacity: "1" }), ctx))).toEqual([
      "capacity:capacity_too_small",
    ]);
    expect(codes(validateBulkRow(row({ capacity: "51" }), ctx))).toEqual([
      "capacity:capacity_too_large",
    ]);
    expect(codes(validateBulkRow(row({ cost_pkr: "free" }), ctx))).toEqual([
      "cost_pkr:cost_invalid",
    ]);
    expect(codes(validateBulkRow(row({ audience: "" }), ctx))).toEqual([
      "audience:audience_required",
    ]);
    expect(codes(validateBulkRow(row({ audience: "everyone" }), ctx))).toEqual([
      "audience:audience_required",
    ]);
    expect(codes(validateBulkRow(row({ join_mode: "maybe" }), ctx))).toEqual([
      "join_mode:join_mode_required",
    ]);
    expect(codes(validateBulkRow(row({ skill_level: "godlike" }), ctx))).toEqual([
      "skill_level:skill_required",
    ]);
  });

  it("lists every problem of a row in column order, one per column", () => {
    const result = validateBulkRow(row({ host: "", title: "x", capacity: "0", area: "" }), ctx);
    expect(codes(result)).toEqual([
      "host:host_required",
      "title:title_too_short",
      "area:area_required",
      "capacity:capacity_too_small",
    ]);
  });

  it("treats a malformed row as a bad row, never a crash", () => {
    for (const input of [
      null,
      undefined,
      "x",
      3,
      {},
      { row: 5 },
      { row: 5, values: { title: 5 } },
    ]) {
      const result = validateBulkRow(input, ctx);
      expect(result.ok).toBe(false);
      expect(codes(result)).toEqual(["row:invalid_row"]);
    }
    expect(validateBulkRow({ row: 7 }, ctx).row).toBe(7);
  });
});

describe("validateBulkRows: a file with bad rows", () => {
  it("accepts the good rows and reports the bad ones with their spreadsheet row numbers", () => {
    const rows = [
      row({}, 2),
      row({ title: "x" }, 3),
      row({ title: "Second plan", capacity: "12" }, 4),
      row({ city: "atlantis" }, 5),
    ];
    const result = validateBulkRows(rows, ctx);
    expect(result.okCount).toBe(2);
    expect(result.errorCount).toBe(2);
    expect(result.rows.map((r) => [r.row, r.ok])).toEqual([
      [2, true],
      [3, false],
      [4, true],
      [5, false],
    ]);
  });

  it("flags the same plan twice in one file (same host, title and start)", () => {
    const result = validateBulkRows(
      [row({}, 2), row({ title: "SUNDAY  cricket" }, 3), row({ starts_at: "2026-12-27 07:00" }, 4)],
      ctx,
    );
    expect(result.rows.map((r) => r.ok)).toEqual([true, false, true]);
    const second = result.rows[1];
    expect(second && !second.ok && second.errors).toEqual([
      { column: "title", code: "duplicate_in_file" },
    ]);
  });

  it("collects each valid phone once for one lookup", () => {
    expect(
      hostPhonesOf([
        row({}, 2),
        row({ host: "03001111111" }, 3),
        row({ host: "x" }, 4),
        row({ host: "03002222222" }, 5),
      ]),
    ).toEqual(["923001111111", "923002222222"]);
  });

  it("works end to end from CSV text (bad rows named, good rows kept)", () => {
    const text = [
      "host,city,category,title,starts_at,area,meeting_point,capacity,audience",
      "+923001111111,lahore,sports,Morning cricket,2026-12-26 07:00,Gulberg,Gate 2,8,family",
      "+923001111111,lahore,sports,A,2026-12-26 07:00,Gulberg,Gate 2,8,family",
      "+923009999999,lahore,sports,Unknown host plan,2026-12-26 07:00,Gulberg,Gate 2,8,family",
      "+923002222222,lahore,sports,Boys night,2026-12-26 20:00,DHA,Cafe,6,men_only",
    ].join("\n");
    const parsed = parseBulkCsv(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = validateBulkRows(parsed.rows, ctx);
    expect(result.rows.map((r) => [r.row, r.ok])).toEqual([
      [2, true],
      [3, false],
      [4, false],
      [5, true],
    ]);
  });
});

describe("a host given by e-mail address", () => {
  it("is found by the exact address, whatever the capitals", () => {
    expect(validateBulkRow(row({ host: " Sara@Gmail.com " }), ctx)).toMatchObject({
      ok: true,
      host: { id: NO_PHONE.id },
      plan: { hostId: NO_PHONE.id },
    });
  });

  it("says when nobody has it or it isn't an address", () => {
    const code = (host: string) => {
      const result = validateBulkRow(row({ host }), ctx);
      return result.ok ? null : result.errors[0]?.code;
    };
    expect(code("other@gmail.com")).toBe("host_not_found");
    expect(code("sara@gmail")).toBe("host_invalid");
  });

  it("collects the addresses of a file once each, apart from the numbers", () => {
    const rows = ["Sara@gmail.com", "sara@gmail.com", "x@", "+923001111111"].map((host) =>
      row({ host }),
    );
    expect(hostEmailsOf(rows)).toEqual(["sara@gmail.com"]);
    expect(hostPhonesOf(rows)).toEqual(["923001111111"]);
  });

  it("may be in a column called e-mail", () => {
    const parsed = parseBulkCsv(
      "host_email,city,category,title,starts_at,area,meeting_point,capacity,audience\nsara@gmail.com,lahore,sports,T,2026-12-26 07:00,G,Gate,5,family",
    );
    expect(parsed.ok && parsed.rows[0]?.values.host).toBe("sara@gmail.com");
  });
});
