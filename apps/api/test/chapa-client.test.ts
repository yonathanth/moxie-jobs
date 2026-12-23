import { afterEach, describe, expect, it, vi } from "vitest";
import { isHostedVia } from "@ethio/shared";
import { ChapaClient } from "../src/billing/chapa.client";

const row = (ref: string, createdAt: string) => ({ chapa_reference: ref, merchant_reference: null, amount: 20398, service_fee: 498, status: "SUCCESS", payment_method: "telebirr", created_at: createdAt });
const page = (items: unknown[], next: string | null) => new Response(JSON.stringify({ status: "success", data: { items, pagination: { next_cursor: next, has_more: !!next } } }));

afterEach(() => vi.unstubAllGlobals());

describe("ChapaClient.list", () => {
  it("follows the pages on our own base URL and stops at the start date", async () => {
    const calls: string[] = [];
    const pages = [
      page([row("CH3", "2026-12-20T10:00:00Z")], "https://elsewhere.example/v2/payments?cursor=abc%3D%3D&limit=100"),
      page([row("CH2", "2026-12-15T10:00:00Z"), row("CH1", "2026-11-01T10:00:00Z")], "https://elsewhere.example/v2/payments?cursor=def&limit=100"),
    ];
    vi.stubGlobal("fetch", async (url: string) => (calls.push(url), pages[calls.length - 1]!));
    const list = await new ChapaClient("CHAPA_TEST_x", "https://chapa.test/v2").list(new Date("2026-12-01T00:00:00Z"));
    expect(list.map((p) => p.chapaReference)).toEqual(["CH3", "CH2"]);
    expect(list[0]).toMatchObject({ amountCents: 20398, feeCents: 498, status: "SUCCESS", method: "telebirr" });
    expect(calls).toEqual(["https://chapa.test/v2/payments?limit=100", "https://chapa.test/v2/payments?limit=100&cursor=abc%3D%3D"]);
  });

  it("fails rather than report an unreadable list as empty", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ status: "success", data: {} })));
    await expect(new ChapaClient("CHAPA_TEST_x", "https://chapa.test/v2").list(new Date())).rejects.toThrow();
  });
});

describe("ChapaClient.hosted", () => {
  it("opens Chapa's page with only the bank they picked", async () => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ status: "success", data: { checkout_url: "https://checkout.test/x" } }));
    });
    const req = { amountCents: 19900, reference: "gj1", idempotencyKey: "k", returnUrl: "https://app.test/done", title: "Gursha Jobs", description: "Pro" };
    const client = new ChapaClient("CHAPA_TEST_x", "https://chapa.test/v2");
    expect(await client.hosted({ ...req, methods: ["cbebank"] })).toEqual({ checkoutUrl: "https://checkout.test/x" });
    expect(sent.preferred_payment_methods).toEqual(["cbebank"]);
    await client.hosted(req);
    expect(sent).not.toHaveProperty("preferred_payment_methods");
  });

  it("knows which payments were made on the page", () => {
    expect(["hosted", "hosted:cbebank", "cbebank", "cbebirr", null].map(isHostedVia)).toEqual([true, true, false, false, false]);
  });
});
