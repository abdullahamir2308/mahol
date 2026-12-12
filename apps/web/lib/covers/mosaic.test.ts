import { describe, expect, it } from "vitest";
import { MOSAIC_CANDIDATES, pickMosaic } from "./mosaic";
import { libraryPhoto, resolveCover } from "./resolve";

const plan = (id: string, slug: string, preset: string | null) => ({
  id,
  category_slug: slug,
  cover_path: null,
  cover_preset: preset,
  cover_color: null,
});

describe("pickMosaic", () => {
  it("every candidate is a real library photo", () => {
    for (const id of MOSAIC_CANDIDATES) expect(libraryPhoto(id), id).not.toBeNull();
  });

  it("with no previews: four photos from four categories", () => {
    const ids = pickMosaic([]);
    expect(ids).toHaveLength(4);
    expect(new Set(ids.map((id) => id.split("/")[0])).size).toBe(4);
  });

  it("never repeats a photo shown on a preview card", () => {
    const previews = [
      plan("11111111-1111-4111-8111-111111111111", "travel-trips", "travel-trips/6"),
      plan("22222222-2222-4222-8222-222222222222", "sports", "sports/3"),
      plan("33333333-3333-4333-8333-333333333333", "womens-circles", "womens-circles/5"),
    ];
    const ids = pickMosaic(previews);
    expect(ids).toHaveLength(4);
    for (const used of ["travel-trips/6", "sports/3", "womens-circles/5"]) {
      expect(ids).not.toContain(used);
    }
  });

  it("skips an automatic cover's photo too", () => {
    // Find a plan id whose automatic travel photo is the first candidate.
    let id = "";
    for (let n = 0; n < 500 && !id; n++) {
      const candidate = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const cover = resolveCover({ id: candidate, categorySlug: "travel-trips" });
      if (cover.kind === "library" && `${cover.slug}/${cover.n}` === MOSAIC_CANDIDATES[0]) {
        id = candidate;
      }
    }
    expect(id).not.toBe("");
    expect(pickMosaic([plan(id, "travel-trips", null)])).not.toContain(MOSAIC_CANDIDATES[0]);
  });
});
