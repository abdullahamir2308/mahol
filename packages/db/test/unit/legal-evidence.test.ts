import { describe, expect, it } from "vitest";
import { acceptLegalTerms, getLegalVersion, getMyAccountStatus } from "../../src/legal";
import { adminEvidenceStatus, adminViewEvidence } from "../../src/moderation-evidence";
import { completeOnboarding } from "../../src/rpc";
import { createFakeClient } from "./fake-client";

const REPORT = "33333333-3333-4333-8333-333333333333";
const ONBOARDING = {
  firstName: "Sana",
  lastInitial: "K",
  gender: "female",
  isAdult: true,
  cityId: REPORT,
  interestIds: [REPORT],
  locale: "en",
} as const;

describe("legal wrappers", () => {
  it("maps the version and the account status", async () => {
    const { client } = createFakeClient({
      "rpc:get_legal_version": [
        { data: [{ version: "draft-1", is_placeholder: true }], error: null },
      ],
      "rpc:get_my_account_status": [
        {
          data: { status: "banned", legal_version: "draft-1", legal_accepted: false },
          error: null,
        },
        { data: null, error: null },
      ],
    });
    expect(await getLegalVersion(client)).toEqual({ version: "draft-1", isPlaceholder: true });
    expect(await getMyAccountStatus(client)).toEqual({
      status: "banned",
      legalVersion: "draft-1",
      legalAccepted: false,
    });
    await expect(getMyAccountStatus(client)).rejects.toMatchObject({ code: "unknown" });
  });

  it("maps legal_version_outdated", async () => {
    const { client } = createFakeClient({
      "rpc:accept_legal_terms": [
        { data: null, error: { message: "legal_version_outdated", code: "P0001" } },
      ],
    });
    await expect(acceptLegalTerms(client, "draft-0", "en")).rejects.toMatchObject({
      code: "legal_version_outdated",
    });
  });

  it("completeOnboarding sends the version only when there is one", async () => {
    const ok = { data: null, error: null };
    const { client, rpcCalls } = createFakeClient({ "rpc:complete_onboarding": [ok, ok] });
    await completeOnboarding(client, ONBOARDING);
    await completeOnboarding(client, { ...ONBOARDING, legalVersion: "draft-1" });
    expect(rpcCalls[0]?.args).not.toHaveProperty("p_legal_version");
    expect(rpcCalls[1]?.args).toMatchObject({ p_legal_version: "draft-1" });
  });
});

describe("adminEvidenceStatus", () => {
  it("returns the reports that still have a copy, in batches of 200", async () => {
    const ids = Array.from(
      { length: 201 },
      (_, i) => `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`,
    );
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_evidence_status": [
        {
          data: [
            { report_id: ids[0], kept: true },
            { report_id: ids[1], kept: false },
          ],
          error: null,
        },
        { data: [{ report_id: ids[200], kept: true }], error: null },
      ],
    });
    expect([...(await adminEvidenceStatus(client, [...ids, ids[0]!]))]).toEqual([ids[0], ids[200]]);
    expect(rpcCalls.map((c) => (c.args as { p_report_ids: string[] }).p_report_ids.length)).toEqual(
      [200, 1],
    );
  });

  it("asks nothing for an empty list, and types an error", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_evidence_status": [{ data: null, error: { message: "forbidden", code: "42501" } }],
    });
    expect((await adminEvidenceStatus(client, [])).size).toBe(0);
    expect(rpcCalls).toEqual([]);
    await expect(adminEvidenceStatus(client, [REPORT])).rejects.toMatchObject({
      message: "forbidden",
    });
  });
});

describe("adminViewEvidence", () => {
  it("de-duplicates ids and refuses anything but uuids", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_view_evidence": [{ data: [], error: null }],
    });
    expect(await adminViewEvidence(client, [REPORT, REPORT])).toEqual([]);
    expect(rpcCalls[0]?.args).toEqual({ p_report_ids: [REPORT] });
    await expect(adminViewEvidence(client, ["nope"])).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(adminViewEvidence(client, [])).rejects.toMatchObject({ code: "invalid_input" });
  });
});
