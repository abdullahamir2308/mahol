import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeCursor } from "@mahol/db";
import { loadDiscoverContext, loadPlansPage, PAGE_SIZE } from "../../../(shell)/discover/_lib/data";
import { NO_FILTERS } from "../../../(shell)/discover/_lib/filters";
import {
  anonymousClient,
  categoryIds,
  createTestCity,
  daysFromNow,
  insertPlan,
  INTEGRATION,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "./integration-support";
import { loadPlanPage } from "./load";
import { performJoin } from "./perform-join";

/**
 * The plan page and Discover data layers against the real database (RLS, RPCs, triggers).
 * Needs the local stack: `pnpm db:start`, then run with E2E_SUPABASE=1. Skipped otherwise.
 */
describe.skipIf(!INTEGRATION)("plan page and Discover data (local Supabase)", () => {
  let admin: TestUser;
  let maleHost: TestUser;
  let femaleHost: TestUser;
  let male: TestUser;
  let female: TestUser;
  let city: { id: string; slug: string };
  let categories: { id: string; slug: string }[] = [];
  const planIds: string[] = [];
  const ids = { family: "", women: "", men: "", open: "", full: "" };
  const PRIVATE_MEETING = "IT-private-gate";
  const PRIVATE_DESC = "IT-private-description";
  const TITLE_WOMEN = unique("IT Women");

  beforeAll(async () => {
    [admin, maleHost, femaleHost, male, female] = await Promise.all([
      signInUser("admin"),
      signInUser("maleHost"),
      signInUser("femaleHost"),
      signInUser("male"),
      signInUser("female"),
    ]);
    city = await createTestCity(admin);
    categories = await categoryIds(admin.client);
    const base = { cityId: city.id, categoryId: categories[0]!.id };

    ids.family = await insertPlan(maleHost, {
      ...base,
      title: unique("IT Family"),
      startsAt: daysFromNow(3),
      meetingPoint: PRIVATE_MEETING,
      description: PRIVATE_DESC,
    });
    ids.women = await insertPlan(femaleHost, {
      ...base,
      title: TITLE_WOMEN,
      startsAt: daysFromNow(3, 1),
      audience: "women_only",
      meetingPoint: PRIVATE_MEETING,
    });
    ids.men = await insertPlan(maleHost, {
      ...base,
      title: unique("IT Men"),
      startsAt: daysFromNow(3, 2),
      audience: "men_only",
    });
    ids.open = await insertPlan(maleHost, {
      ...base,
      title: unique("IT Open"),
      startsAt: daysFromNow(3, 3),
      joinMode: "open",
      meetingPoint: PRIVATE_MEETING,
    });
    ids.full = await insertPlan(maleHost, {
      ...base,
      title: unique("IT Full"),
      startsAt: daysFromNow(3, 4),
      joinMode: "open",
      capacity: 1,
    });
    planIds.push(...Object.values(ids));
  });

  afterAll(async () => {
    if (admin) await removePlansAndCity(admin, planIds, city?.id);
  });

  describe("loadPlanPage", () => {
    it("logged out: a family plan shows public fields only", async () => {
      const data = await loadPlanPage(anonymousClient(), null, ids.family, "en");
      expect(data.kind).toBe("plan");
      if (data.kind !== "plan") return;
      expect(data.viewer).toEqual({ signedIn: false, isHost: false, membership: null });
      expect(data.view.description).toBeNull();
      expect(data.meeting).toBeNull();
      expect(data.people).toEqual([]);
      expect(data.view.host.name).toMatch(/^[A-Za-z]+$/); // first name only
      expect(JSON.stringify(data)).not.toContain(PRIVATE_MEETING);
      expect(JSON.stringify(data)).not.toContain(PRIVATE_DESC);
    });

    it("logged out: gendered plans are 'restricted' with nothing else, a missing plan is unavailable", async () => {
      const women = await loadPlanPage(anonymousClient(), null, ids.women, "en");
      expect(women).toEqual({ kind: "restricted", audience: "women_only", signedIn: false });
      const men = await loadPlanPage(anonymousClient(), null, ids.men, "en");
      expect(men).toEqual({ kind: "restricted", audience: "men_only", signedIn: false });
      expect(JSON.stringify(women)).not.toContain(TITLE_WOMEN);

      const missing = await loadPlanPage(
        anonymousClient(),
        null,
        "00000000-0000-4000-8000-00000000dead",
        "en",
      );
      expect(missing).toEqual({ kind: "unavailable" });
    });

    it("signed in, audience excluded: indistinguishable from a missing plan", async () => {
      expect(await loadPlanPage(male.client, male.id, ids.women, "en")).toEqual({
        kind: "unavailable",
      });
      expect(await loadPlanPage(female.client, female.id, ids.men, "en")).toEqual({
        kind: "unavailable",
      });
    });

    it("signed in, not a member: description yes, meeting point no", async () => {
      const data = await loadPlanPage(male.client, male.id, ids.family, "en");
      expect(data.kind).toBe("plan");
      if (data.kind !== "plan") return;
      expect(data.view.description).toBe(PRIVATE_DESC);
      expect(data.view.host.name).toMatch(/^[A-Za-z]+ [A-Z]\.$/); // first name + initial
      expect(data.meeting).toBeNull();
      expect(data.viewer).toMatchObject({ signedIn: true, isHost: false, membership: null });
    });

    it("the audience's own gender can open the gendered plan", async () => {
      const data = await loadPlanPage(female.client, female.id, ids.women, "en");
      expect(data.kind).toBe("plan");
    });

    it("the host sees the meeting point and is flagged as host", async () => {
      const data = await loadPlanPage(maleHost.client, maleHost.id, ids.family, "en");
      expect(data.kind === "plan" && data.viewer.isHost).toBe(true);
      expect(data.kind === "plan" && data.meeting?.text).toBe(PRIVATE_MEETING);
    });

    it("Urdu readers get the Urdu category and city names", async () => {
      const data = await loadPlanPage(male.client, male.id, ids.family, "ur");
      expect(data.kind === "plan" && data.view.categoryName).toMatch(/[؀-ۿ]/);
    });
  });

  describe("performJoin", () => {
    it("open plan: approved at once, and joining again changes nothing", async () => {
      expect(await performJoin(female.client, ids.open)).toEqual({
        status: "done",
        member: "approved",
      });
      expect(await performJoin(female.client, ids.open)).toEqual({
        status: "done",
        member: "approved",
      });
      // Now a member: the page shows the meeting point.
      const data = await loadPlanPage(female.client, female.id, ids.open, "en");
      expect(data.kind === "plan" && data.viewer.membership).toBe("approved");
      expect(data.kind === "plan" && data.meeting?.text).toBe(PRIVATE_MEETING);
      expect(data.kind === "plan" && data.people.length).toBe(1);
    });

    it("approval plan: requested", async () => {
      expect(await performJoin(male.client, ids.family)).toEqual({
        status: "done",
        member: "requested",
      });
    });

    it("full plan: waitlisted", async () => {
      expect(await performJoin(male.client, ids.full)).toEqual({
        status: "done",
        member: "approved",
      });
      expect(await performJoin(female.client, ids.full)).toEqual({
        status: "done",
        member: "waitlisted",
      });
    });

    it("errors keep the database's code: a hidden plan is 'not found', your own is 'already host'", async () => {
      expect(await performJoin(male.client, ids.women)).toEqual({
        status: "error",
        code: "plan_not_found",
      });
      expect(await performJoin(maleHost.client, ids.family)).toEqual({
        status: "error",
        code: "already_host",
      });
      expect(await performJoin(anonymousClient(), ids.family)).toEqual({
        status: "error",
        code: expect.stringMatching(/not_authenticated|unknown/),
      });
    });
  });

  describe("Discover data", () => {
    const listAll = async (user: TestUser, filters = NO_FILTERS) => {
      const context = await loadDiscoverContext(user.client, user.id, "en", {
        ...filters,
        city: city.slug,
      });
      const titles: string[] = [];
      const pages: number[] = [];
      let cursor: string | null = null;
      do {
        const page = await loadPlansPage(
          user.client,
          context,
          { ...filters, city: city.slug },
          cursor,
        );
        pages.push(page.items.length);
        titles.push(...page.items.map((p) => p.title));
        cursor = page.nextCursor;
      } while (cursor);
      return { titles, pages, context };
    };

    it("the audience rules hold: women-only reaches women, never men", async () => {
      const asMale = (await listAll(male)).titles;
      const asFemale = (await listAll(female)).titles;
      expect(asMale.some((t) => t.startsWith("IT Women"))).toBe(false);
      expect(asFemale.some((t) => t.startsWith("IT Women"))).toBe(true);
      expect(asFemale.some((t) => t.startsWith("IT Men"))).toBe(false);
      expect(asMale.some((t) => t.startsWith("IT Men"))).toBe(true);
    });

    it("pages are PAGE_SIZE long, ordered by start time, with no repeats", async () => {
      const extra = PAGE_SIZE + 3;
      const mine: string[] = [];
      for (let n = 0; n < extra; n++) {
        mine.push(
          await insertPlan(maleHost, {
            cityId: city.id,
            categoryId: categories[1]!.id,
            title: `IT Page ${String(n).padStart(2, "0")}`,
            startsAt: daysFromNow(20, n),
          }),
        );
      }
      planIds.push(...mine);

      const { titles, pages } = await listAll(male);
      expect(pages[0]).toBe(PAGE_SIZE);
      expect(pages.slice(0, -1).every((n) => n === PAGE_SIZE)).toBe(true);
      expect(new Set(titles).size).toBe(titles.length);
      const paged = titles.filter((t) => t.startsWith("IT Page"));
      expect(paged).toEqual([...paged].sort());
      expect(paged).toHaveLength(extra);
    });

    it("the cursor is opaque and the next page really continues after it", async () => {
      const context = await loadDiscoverContext(male.client, male.id, "en", {
        ...NO_FILTERS,
        city: city.slug,
      });
      const filters = { ...NO_FILTERS, city: city.slug };
      const first = await loadPlansPage(male.client, context, filters, null);
      expect(first.nextCursor).not.toBeNull();
      const decoded = decodeCursor(first.nextCursor);
      expect(decoded?.id).toBe(first.items.at(-1)?.id);
      const second = await loadPlansPage(male.client, context, filters, first.nextCursor);
      expect(second.items[0]!.id).not.toBe(first.items.at(-1)!.id);
      expect(Date.parse(second.items[0]!.starts_at)).toBeGreaterThanOrEqual(
        Date.parse(first.items.at(-1)!.starts_at),
      );
    });

    it("category filter, unknown category and a day that is over", async () => {
      const filters = { ...NO_FILTERS, city: city.slug };
      const context = await loadDiscoverContext(male.client, male.id, "en", filters);

      const sports = await loadPlansPage(
        male.client,
        context,
        { ...filters, category: categories[1]!.slug },
        null,
      );
      expect(sports.items.length).toBeGreaterThan(0);
      expect(sports.items.every((p) => p.category_id === categories[1]!.id)).toBe(true);

      expect(
        (
          await loadPlansPage(
            male.client,
            context,
            { ...filters, category: "no-such-category" },
            null,
          )
        ).items,
      ).toEqual([]);
      expect(
        (await loadPlansPage(male.client, context, { ...filters, date: "2020-01-01" }, null)).items,
      ).toEqual([]);
    });

    it("the profile city is the default, an explicit ?city= wins", async () => {
      const home = await loadDiscoverContext(female.client, female.id, "en", NO_FILTERS);
      expect(home.city).not.toBeNull();
      const explicit = await loadDiscoverContext(female.client, female.id, "en", {
        ...NO_FILTERS,
        city: city.slug,
      });
      expect(explicit.city?.slug).toBe(city.slug);
    });
  });
});
