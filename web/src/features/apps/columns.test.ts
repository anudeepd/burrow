import { describe, expect, it } from "vitest";
import { splitAppId } from "./columns";

describe("splitAppId", () => {
  it("keeps the sequence suffix separate from the shared application prefix", () => {
    expect(splitAppId("application_1767000000000_4000")).toEqual({
      prefix: "application_1767000000000_",
      sequence: "4000",
    });
  });

  it("leaves an id without a numeric suffix intact", () => {
    expect(splitAppId("custom-id")).toEqual({ prefix: "custom-id", sequence: "" });
  });
});
