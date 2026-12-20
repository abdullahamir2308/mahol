import { chainStub, type StubCall } from "@/lib/testing/chain-stub";
import { describe, expect, it } from "vitest";
import { applyCrewPrefill, loadCrewForCreate } from "./crew";
import { emptyPlanValues } from "./form";

const CREW = "88888888-8888-4888-8888-888888888888";

const crewRow = {
  id: CREW,
  name: "Saturday walkers",
  category_id: "cat-sports",
  city_id: "city-isb",
  created_from_plan_id: "plan-1",
};
const sourceRow = {
  category_id: "cat-sports",
  city_id: "city-isb",
  title: "Margalla walk",
  description: "Easy pace",
  area_name: "F-9 Park",
  capacity: 6,
  cost_per_person_pkr: 200,
  skill_level: "beginner",
  join_mode: "open",
  audience: "women_only",
};

function db(rows: { crews?: unknown; plans?: unknown }, error?: { message: string }) {
  return chainStub((table: string, _calls: StubCall[]) =>
    error ? { error } : { data: (rows as Record<string, unknown>)[table] ?? null },
  );
}

describe("loadCrewForCreate", () => {
  it.each([undefined, null, "", "nope", 42, ["a"], "../etc/passwd"])(
    "opens a normal new plan for %j, without a query",
    async (param) => {
      const stub = db({});
      expect(await loadCrewForCreate(stub.client, param)).toBeNull();
      expect(stub.calls).toEqual([]);
    },
  );

  it("is null when the crew is not visible to the host (not their crew, or none)", async () => {
    expect(await loadCrewForCreate(db({ crews: null }).client, CREW)).toBeNull();
  });

  it("starts like the crew's last plan, with the crew's name as the title", async () => {
    const found = await loadCrewForCreate(db({ crews: crewRow, plans: sourceRow }).client, CREW);
    expect(found).toMatchObject({ id: CREW, name: "Saturday walkers" });
    expect(found!.prefill).toMatchObject({
      categoryId: "cat-sports",
      cityId: "city-isb",
      title: "Saturday walkers",
      areaName: "F-9 Park",
      capacity: 6,
      costTotal: 1200,
      skillLevel: "beginner",
      joinMode: "open",
      audience: "women_only",
    });
  });

  it("still opens for a crew whose first plan was deleted, with the crew's own category and city", async () => {
    const found = await loadCrewForCreate(
      db({ crews: { ...crewRow, created_from_plan_id: null } }).client,
      CREW,
    );
    expect(found!.prefill).toMatchObject({ categoryId: "cat-sports", cityId: "city-isb" });
    expect(found!.prefill.title).toBe("Saturday walkers");
  });

  it("throws on a database error", async () => {
    await expect(loadCrewForCreate(db({}, { message: "boom" }).client, CREW)).rejects.toThrow();
  });
});

describe("applyCrewPrefill", () => {
  const base = emptyPlanValues("home-city");

  it("fills in what the crew's plans share and leaves the date and meeting point for the host", () => {
    const values = applyCrewPrefill(base, {
      categoryId: "cat-sports",
      cityId: "city-isb",
      title: "Saturday walkers",
      description: "Easy pace",
      areaName: "F-9 Park",
      capacity: 6,
      costTotal: 1200,
      skillLevel: "beginner",
      joinMode: "open",
      audience: "women_only",
    });
    expect(values).toMatchObject({
      categoryId: "cat-sports",
      cityId: "city-isb",
      title: "Saturday walkers",
      areaName: "F-9 Park",
      capacity: 6,
      costTotal: 1200,
      skillLevel: "beginner",
      joinMode: "open",
      audience: "women_only",
      startsAt: null,
      meetingPoint: "",
      mapsUrl: "",
    });
  });

  it("falls back to the form's defaults for values it does not recognise, and never to a mixed audience", () => {
    const values = applyCrewPrefill(base, {
      categoryId: "c",
      cityId: "x",
      title: "T",
      description: "",
      areaName: "",
      capacity: 8,
      costTotal: null,
      skillLevel: "grandmaster",
      joinMode: "whatever",
      audience: null,
    });
    expect(values.skillLevel).toBe(base.skillLevel);
    expect(values.joinMode).toBe(base.joinMode);
    expect(values.audience).toBeNull();
  });
});
