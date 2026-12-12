import { describe, expect, it } from "vitest";
import { listPhoneCountries } from "../../src/phone-countries";
import { createFakeClient } from "./fake-client";

const PK = {
  iso_code: "PK",
  calling_code: "92",
  name_key: "pk",
  national_pattern: "^3[0-9]{9}$",
  national_max_digits: 10,
};

describe("listPhoneCountries", () => {
  it("calls list_phone_countries without arguments and returns the rows", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:list_phone_countries": [{ data: [PK], error: null }],
    });
    await expect(listPhoneCountries(client)).resolves.toEqual([PK]);
    expect(rpcCalls).toEqual([{ fn: "list_phone_countries", args: undefined }]);
  });

  it("returns an empty list for a null result", async () => {
    const { client } = createFakeClient({
      "rpc:list_phone_countries": [{ data: null, error: null }],
    });
    await expect(listPhoneCountries(client)).resolves.toEqual([]);
  });

  it("maps errors", async () => {
    const { client } = createFakeClient({
      "rpc:list_phone_countries": [{ data: null, error: { message: "boom", code: "XX000" } }],
    });
    await expect(listPhoneCountries(client)).rejects.toMatchObject({ name: "MaholDbError" });
  });
});
