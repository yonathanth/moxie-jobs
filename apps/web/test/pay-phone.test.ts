import { describe, expect, it } from "vitest";
import { localPhone } from "../src/lib/phone";

// Must agree with the API's normalizePhone (apps/api/src/billing/billing.rules.ts).
describe("localPhone", () => {
  it("accepts the usual ways people write Ethiopian numbers", () => {
    expect(localPhone("0912345678")).toBe("0912345678");
    expect(localPhone("+251 91 234 5678")).toBe("0912345678");
    expect(localPhone("251912345678")).toBe("0912345678");
    expect(localPhone("912345678")).toBe("0912345678");
    expect(localPhone("0712-345-678")).toBe("0712345678");
  });
  it("rejects anything else", () => {
    expect(localPhone("0812345678")).toBeNull();
    expect(localPhone("091234567")).toBeNull();
    expect(localPhone("")).toBeNull();
  });
});
