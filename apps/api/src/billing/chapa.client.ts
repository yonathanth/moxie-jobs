/**
 * Chapa v2 (https://docs.chapa.global/docs/v2), direct charge only: the person never leaves the Mini App.
 *   POST /payments/direct            start: Chapa sends a prompt to their phone (USSD) or a code (OTP)
 *   POST /payments/direct/validate   submit the OTP, or nudge a USSD payment after they answered
 *   GET  /payments/{ref}/verify      the payment's real state (SUCCESS / PENDING / FAILED / …)
 *   GET  /payments?limit=&cursor=     every payment, newest first
 *   GET  /payments/methods           wallets and banks this account can charge directly
 * Amounts are integer cents. Test and live use the same base URL; the key decides the mode.
 */

export class ChapaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requestId?: string,
  ) {
    super(message);
  }
}

export interface ChapaMethod {
  slug: string;
  name: string;
  logo: string | null;
  /** Minimum in cents for ETB in Ethiopia. */
  minCents: number;
}

export interface ChapaCharge {
  chapaReference: string;
  /** "USSD" (approve the prompt) or "OTP" (type a code). */
  authType: string;
  status: string;
  expiresAt: string | null;
}

export interface ChapaPayment {
  status: string;
  amount: string | number | null;
  currency: string | null;
  paymentMethod: string | null;
  merchantReference: string | null;
  chapaReference: string | null;
  reason: string | null;
}

/** A row of Chapa's own payment list. Amounts in cents; `amountCents` includes the fee when the customer pays it. */
export interface ChapaListed {
  chapaReference: string;
  merchantReference: string | null;
  status: string;
  amountCents: number;
  feeCents: number;
  method: string | null;
  createdAt: Date;
}

const LIST_PAGE = 100;
/** Safety stop for listing: 50 pages = 5,000 payments. */
const LIST_MAX_PAGES = 50;

type Json = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

export class ChapaClient {
  constructor(
    private readonly key: string,
    private readonly base = "https://api.chapa.global/v2",
  ) {}

  /** Test keys start CHAPA_TEST_: then the "test" method is offered too. */
  get testMode(): boolean {
    return this.key.startsWith("CHAPA_TEST_");
  }

  private async call(path: string, init: { method?: string; body?: Json; idempotencyKey?: string } = {}): Promise<Json> {
    const res = await fetch(`${this.base.replace(/\/$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${this.key}`,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    const json = ((await res.json().catch(() => null)) ?? {}) as Json;
    if (!res.ok || json.status === "error") {
      const err = (json.error ?? {}) as Json;
      const details = (err.details ?? {}) as Json;
      throw new ChapaError(str(json.message) ?? `Chapa ${res.status}`, res.status, str(err.code) ?? undefined, str(details.request_id) ?? undefined);
    }
    return json;
  }

  /** Wallets and banks that can be charged directly, in ETB, in Ethiopia. */
  async methods(): Promise<ChapaMethod[]> {
    const json = await this.call("/payments/methods");
    const list = Array.isArray(json.data) ? (json.data as Json[]) : [];
    return list
      .filter((m) => m.can_process_direct_charge === true)
      .map((m) => {
        const etb = ((m.supported_currencies as Json | undefined)?.ETB ?? {}) as Json;
        const et = ((etb.countries as Json | undefined)?.ET ?? null) as Json | null;
        return { m, et };
      })
      .filter(({ m, et }) => et?.is_enabled === true && (m.slug !== "test" || this.testMode))
      .map(({ m, et }) => ({
        slug: String(m.slug),
        name: String(m.name ?? m.slug),
        logo: str(m.logo),
        minCents: typeof et?.min_amount === "number" ? et.min_amount : 100,
      }));
  }

  /** Starts a charge. `idempotencyKey` = our payment id, so a retried request never charges twice. */
  async charge(req: {
    method: string;
    amountCents: number;
    phone: string;
    reference: string;
    idempotencyKey: string;
    firstName?: string | null;
    lastName?: string | null;
    callbackUrl?: string;
  }): Promise<ChapaCharge> {
    const json = await this.call("/payments/direct", {
      method: "POST",
      idempotencyKey: req.idempotencyKey,
      body: {
        payment_method: req.method,
        amount: req.amountCents,
        currency: "ETB",
        merchant_reference: req.reference,
        customer: {
          phone_number: req.phone,
          ...(req.firstName ? { first_name: req.firstName.slice(0, 50) } : {}),
          ...(req.lastName ? { last_name: req.lastName.slice(0, 50) } : {}),
        },
        ...(req.callbackUrl ? { callback_url: req.callbackUrl } : {}),
      },
    });
    const d = (json.data ?? {}) as Json;
    const ref = str(d.chapa_reference);
    if (!ref) throw new ChapaError("Chapa didn't return a payment reference", 502);
    return { chapaReference: ref, authType: (str(d.auth_type) ?? "USSD").toUpperCase(), status: str(d.payment_status) ?? "PENDING", expiresAt: str(d.expires_at) };
  }

  /**
   * Chapa's own payment page (banks, cards and wallets), for people whose bank can't be charged directly.
   * Returns the page's link (valid ~24 h). Chapa gives no reference here: verify by `reference` (ours).
   */
  async hosted(req: {
    amountCents: number;
    reference: string;
    idempotencyKey: string;
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
    callbackUrl?: string;
    returnUrl: string;
    title: string;
    description: string;
    /** Chapa slugs to show on the page; all of the account's when left out. */
    methods?: string[];
  }): Promise<{ checkoutUrl: string }> {
    const json = await this.call("/payments/hosted", {
      method: "POST",
      idempotencyKey: req.idempotencyKey,
      body: {
        amount: req.amountCents,
        currency: "ETB",
        merchant_reference: req.reference,
        customer: {
          ...(req.firstName ? { first_name: req.firstName.slice(0, 50) } : {}),
          ...(req.lastName ? { last_name: req.lastName.slice(0, 50) } : {}),
          ...(req.phone ? { phone_number: req.phone } : {}),
        },
        return_url: req.returnUrl,
        ...(req.methods?.length ? { preferred_payment_methods: req.methods } : {}),
        ...(req.callbackUrl ? { callback_url: req.callbackUrl } : {}),
        customization: { title: req.title.slice(0, 40), description: req.description.slice(0, 80) },
      },
    });
    const url = str(((json.data ?? {}) as Json).checkout_url);
    if (!url) throw new ChapaError("Chapa didn't return a payment page", 502);
    return { checkoutUrl: url };
  }

  /** Submits the OTP, or (no otp) asks Chapa to check a USSD payment the person has answered. Returns the status it reports. */
  async validate(req: { reference: string; method: string; otp?: string }): Promise<string | null> {
    const json = await this.call("/payments/direct/validate", {
      method: "POST",
      body: { reference: req.reference, payment_method: req.method, ...(req.otp ? { otp: req.otp } : {}) },
    });
    const d = (json.data ?? {}) as Json;
    return str(d.payment_status) ?? str(d.status);
  }

  /** Chapa's payments created since then, newest first. Throws rather than return part of the list. */
  async list(since: Date): Promise<ChapaListed[]> {
    const out: ChapaListed[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const json = await this.call(`/payments?limit=${LIST_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      const data = (json.data ?? {}) as Json;
      if (!Array.isArray(data.items)) throw new ChapaError("Chapa's payment list looks different", 502);
      for (const m of data.items as Json[]) {
        const ref = str(m.chapa_reference);
        const createdAt = new Date(String(m.created_at));
        if (!ref || Number.isNaN(createdAt.getTime())) continue;
        if (createdAt < since) return out;
        out.push({
          chapaReference: ref,
          merchantReference: str(m.merchant_reference),
          status: str(m.status) ?? "PENDING",
          amountCents: Number(m.amount) || 0,
          feeCents: Number(m.service_fee) || 0,
          method: str(m.payment_method),
          createdAt,
        });
      }
      const paging = (data.pagination ?? {}) as Json;
      const next = str(paging.next_cursor);
      if (!next || paging.has_more === false) return out;
      // Chapa gives the next page as a full link; only its cursor is used, always against our own base URL.
      cursor = next.includes("cursor=") ? new URL(next, this.base).searchParams.get("cursor") : next;
      if (!cursor) return out;
    }
    throw new ChapaError("Too many payments to check at once", 502);
  }

  /** The payment's real state. `reference` = Chapa's reference or ours. */
  async verify(reference: string): Promise<ChapaPayment> {
    const json = await this.call(`/payments/${encodeURIComponent(reference)}/verify`);
    const d = (json.data ?? {}) as Json;
    return {
      status: str(d.status) ?? "PENDING",
      amount: (d.amount as string | number | undefined) ?? null,
      currency: str(d.currency),
      paymentMethod: str(d.payment_method),
      merchantReference: str(d.merchant_reference),
      chapaReference: str(d.chapa_reference),
      reason: str(d.reason) ?? str(d.failure_reason),
    };
  }
}
