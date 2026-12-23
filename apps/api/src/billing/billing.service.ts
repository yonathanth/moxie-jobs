import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Payment, User } from "@ethio/db";
import {
  DEFAULT_PLAN_LIMITS,
  PLAN_NAME,
  PLAN_RANK,
  CV_PRODUCTS,
  PLANS,
  resolveLimits,
  resolvePrices,
  type CheckoutRequest,
  type CheckoutResponse,
  type PackCheckoutRequest,
  type PaymentCheckDto,
  type SettleOutcome,
  type PayMethodDto,
  type PayWith,
  type PaymentDto,
  type PricingDto,
  CV_PACKS,
  CV_PACK_CONTENTS,
  CBE_BANK_METHOD,
  HOSTED_METHOD,
  isHostedVia,
  cvPacks,
  resolveCvPackPrices,
  type CvPackId,
} from "@ethio/shared";
import { BotService } from "../bot/bot.service";
import { CreatorsService } from "../creators/creators.service";
import { CvService } from "../cv/cv.service";
import { ENV, type Env } from "../config/config.module";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { amountCovers, chapaSignatureValid, chapaState, comparePayments, coveringGrant, failureMessage, merchantReference, netBirr, nextPlanPeriod, normalizePhone, toCents } from "./billing.rules";
import { ChapaClient, ChapaError, type ChapaPayment } from "./chapa.client";

/** Don't ask Chapa about the same payment more often than this (the Mini App polls every few seconds). */
const VERIFY_GAP_MS = 3_000;
/** Chapa's prompts expire within minutes; a charge still pending after this is closed as failed. */
const ABANDON_AFTER_MS = 30 * 60_000;
/** Chapa's payment page ("Bank or card") stays valid about a day. */
const HOSTED_ABANDON_AFTER_MS = 24 * 60 * 60_000;
/** Pending payments are re-checked this often, in case Chapa's webhook never arrives. */
const RECONCILE_EVERY_MS = 2 * 60_000;
/**
 * Some wallets (Awash Birr, CBE Birr) report a payment as paid hours or days after we closed it as expired.
 * Our closed payments are compared with Chapa's list this often, this far back, and late money is recorded.
 */
const LATE_CHECK_EVERY_MS = 60 * 60_000;
const LATE_CHECK_FIRST_MS = 60_000;
const LATE_CHECK_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;
/** Chapa's list of wallets and banks is cached this long. */
const METHODS_TTL_MS = 10 * 60_000;
/**
 * CBE Mobile Banking is only on Chapa's page (their support, 2026-12-23): not in `GET /payments/methods`, so we
 * add it, last. If Chapa ever lists it for direct charge, theirs is used and this one is dropped.
 */
const CBE_BANK: PayMethodDto = {
  id: CBE_BANK_METHOD,
  name: "CBE Mobile Banking",
  logo: "/cbe.webp", // in apps/web/public: the original is 336 KB
  minAmount: 1,
  page: true,
};
/** Shown when Chapa refuses our own key (401/403): nothing the person can fix, so no retry loop on a raw code. */
const PAYMENTS_PAUSED = "Payments are paused for a short while on our side. Nothing was charged. Please try again later today.";
/** Admins are told about a refused key at most this often. */
const AUTH_ALERT_EVERY_MS = 60 * 60_000;

/** Chapa refused our credentials (revoked key, restricted account): our problem, not the payer's. */
function chapaRefusedUs(err: unknown): err is ChapaError {
  return err instanceof ChapaError && (err.status === 401 || err.status === 403);
}

/** Chapa's own words about what was entered; our "Chapa 4xx" fallback (no message from Chapa) isn't one. */
function chapaUserMessage(err: ChapaError): string | null {
  return /^Chapa \d{3}$/.test(err.message) ? null : err.message;
}

@Injectable()
export class BillingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);
  private readonly chapa: ChapaClient | null;
  private readonly lastVerify = new Map<string, number>();
  private methodsCache: { at: number; list: PayMethodDto[] } | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;
  private lateTimers: NodeJS.Timeout[] = [];
  private reconciling = false;
  private checkingLate = false;
  private authAlertAt = 0;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly bot: BotService,
    private readonly cvs: CvService,
    private readonly creators: CreatorsService,
  ) {
    this.chapa = env.CHAPA_SECRET_KEY ? new ChapaClient(env.CHAPA_SECRET_KEY, env.CHAPA_BASE_URL) : null;
    if (!this.chapa) this.logger.warn("Chapa not configured (CHAPA_SECRET_KEY): payments disabled");
    else if (this.chapa.testMode) this.logger.warn("Chapa is in TEST mode: no real money moves");
  }

  // Production only: activating a payment messages the user, and a local API must not act on the live database's payments.
  onModuleInit() {
    if (!this.chapa || this.env.NODE_ENV !== "production") return;
    this.reconcileTimer = setInterval(() => void this.reconcile(), RECONCILE_EVERY_MS);
    this.reconcileTimer.unref();
    this.lateTimers = [setTimeout(() => void this.recordLatePayments(), LATE_CHECK_FIRST_MS), setInterval(() => void this.recordLatePayments(), LATE_CHECK_EVERY_MS)];
    for (const t of this.lateTimers) t.unref();
  }

  onModuleDestroy() {
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    for (const t of this.lateTimers) clearTimeout(t);
  }

  /** Re-checks pending payments with Chapa; verify() also closes ones abandoned for ABANDON_AFTER_MS. */
  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const pending = await this.prisma.payment.findMany({
        where: { status: "pending", createdAt: { lt: new Date(Date.now() - 60_000) } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      for (const { id } of pending) {
        await this.verify(id).catch((err: unknown) => this.logger.warn(`reconcile ${id} failed: ${String(err)}`));
      }
    } catch (err) {
      this.logger.error(`reconcile failed: ${String(err)}`);
    } finally {
      this.reconciling = false;
    }
  }

  /** Finds payments Chapa got after we closed them, records each, and tells the admins. */
  async recordLatePayments(): Promise<void> {
    if (this.checkingLate) return;
    this.checkingLate = true;
    try {
      const { found } = await this.compare(LATE_CHECK_DAYS);
      const done: string[] = [];
      for (const { kind, payment } of found) {
        if (kind !== "unrecorded" || !payment) continue;
        const outcome = await this.settle(payment.id).catch((err: unknown) => {
          this.logger.warn(`late payment ${payment.id} not recorded: ${String(err)}`);
          return null;
        });
        if (outcome === "recorded" || outcome === "covered") {
          done.push(`${payment.amount} Birr, ${describe(payment)}${outcome === "covered" ? " (you had already given the plan)" : ""}`);
        }
      }
      if (done.length) this.tellAdmins(`Chapa confirmed ${done.length === 1 ? "a payment" : `${done.length} payments`} late. Recorded now:\n${done.join("\n")}`);
    } catch (err) {
      this.logger.warn(`late payment check failed: ${String(err)}`);
    } finally {
      this.checkingLate = false;
    }
  }

  /** Chapa's payments of the last days next to ours. Reads only. */
  private async compare(days: number) {
    if (!this.chapa) throw new ServiceUnavailableException("Payments are not available right now");
    const since = new Date(Date.now() - days * DAY_MS);
    const listed = await this.chapa.list(since);
    const ours = await this.prisma.payment.findMany({
      // A little further back than the list: our row is made just before Chapa's.
      where: { provider: "chapa", createdAt: { gte: new Date(since.getTime() - 60 * 60_000) } },
      include: { user: { select: { firstName: true, lastName: true, username: true } } },
    });
    return { since, listed, ours, found: comparePayments(listed, ours) };
  }

  /** Admin → Payments check. */
  async checkPayments(days: number): Promise<PaymentCheckDto> {
    const { since, listed, ours, found } = await this.compare(days).catch((err: unknown) => {
      if (!(err instanceof ChapaError)) throw err;
      this.logger.warn(`payments check failed: ${String(err)}`);
      throw new BadGatewayException("Couldn't read Chapa's payments. Please try again in a minute.");
    });
    const paidThere = listed.filter((l) => chapaState(l.status) === "paid");
    const paidHere = ours.filter((p) => p.status === "paid" && p.createdAt >= since);
    return {
      days,
      checked: listed.length,
      chapa: { count: paidThere.length, total: paidThere.reduce((sum, l) => sum + netBirr(l), 0) },
      ours: { count: paidHere.length, total: paidHere.reduce((sum, p) => sum + p.amount, 0) },
      mismatches: found.map(({ kind, chapa, payment }) => ({
        kind,
        paymentId: payment?.id ?? null,
        userId: payment?.userId ?? null,
        name: payment ? [payment.user.firstName, payment.user.lastName].filter(Boolean).join(" ") || payment.user.username || null : null,
        plan: payment?.plan ?? null,
        period: payment?.period ?? null,
        amount: payment?.amount ?? netBirr(chapa),
        method: chapa.method,
        chapaReference: chapa.chapaReference,
        chapaStatus: chapa.status,
        createdAt: chapa.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Records a payment we had closed, if Chapa's verify API says the money came: activates what they bought, or,
   * when an admin already gave that plan by hand, only records the money. Safe to call twice.
   */
  async settle(id: string): Promise<SettleOutcome> {
    if (!this.chapa) throw new ServiceUnavailableException("Payments are not available right now");
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment || payment.provider !== "chapa") throw new NotFoundException("Payment not found");
    if (payment.status === "paid") return "already_paid";
    // A charge that errored before Chapa answered has no Chapa reference: ours finds it.
    const remote = await this.chapa.verify(payment.providerTxnId ?? merchantReference(payment.id)).catch((err: unknown) => {
      if (err instanceof ChapaError && err.status === 404) return null;
      this.logger.warn(`settle ${id}: ${String(err)}`);
      throw new BadGatewayException("Couldn't ask Chapa about this payment. Please try again in a minute.");
    });
    if (!remote || chapaState(remote.status) !== "paid") return "not_paid";
    if ((remote.currency && remote.currency.toUpperCase() !== "ETB") || !amountCovers(payment.amount, remote.amount)) {
      this.logger.error(`late payment ${id}: amount mismatch (expected ${payment.amount} ETB, got ${String(remote.amount)} cents ${remote.currency ?? ""})`);
      throw new ConflictException("Chapa received a different amount than the price, so it wasn't recorded.");
    }
    const [grants, otherPaid] = await Promise.all([
      this.prisma.payment.findMany({ where: { userId: payment.userId, provider: "admin", status: "granted" } }),
      this.prisma.payment.findMany({ where: { userId: payment.userId, provider: "chapa", status: "paid" }, select: { periodStart: true, periodEnd: true } }),
    ]);
    const grant = coveringGrant(payment, grants, otherPaid);
    if (!grant) {
      const row = await this.activate(payment);
      return row.status === "paid" ? "recorded" : "not_paid";
    }
    const now = new Date();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id, status: payment.status },
        data: { status: "paid", paidAt: now, error: null, periodStart: grant.periodStart, periodEnd: grant.periodEnd },
      });
      if (count) await this.creators.recordEarning(tx, payment, now);
      return count > 0;
    });
    if (claimed) this.logger.log(`late payment ${id} recorded: user=${payment.userId}, plan already given by an admin`);
    return claimed ? "covered" : "already_paid";
  }

  async pricing(): Promise<PricingDto> {
    const settings = await this.settings.get();
    const limits = Object.fromEntries(PLANS.map((p) => [p, resolveLimits(p, settings)])) as Record<(typeof PLANS)[number], typeof DEFAULT_PLAN_LIMITS.free>;
    return { currency: "ETB", prices: resolvePrices(settings), limits, packs: cvPacks(settings) };
  }

  /** Wallets and banks people can pay with, straight from Chapa (cached). Telebirr, CBE Birr, M-Pesa first, then Chapa's order. */
  async methods(): Promise<PayMethodDto[]> {
    if (!this.chapa) return [];
    if (this.methodsCache && Date.now() - this.methodsCache.at < METHODS_TTL_MS) return this.methodsCache.list;
    try {
      const order = ["telebirr", "cbebirr", "mpesa"];
      const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
      const list = (await this.chapa.methods())
        .map((m): PayMethodDto => ({ id: m.slug, name: m.name, logo: m.logo, minAmount: Math.ceil(m.minCents / 100) }))
        .sort((a, b) => rank(a.id) - rank(b.id));
      if (list.length && !list.some((m) => m.id === CBE_BANK.id)) list.push(CBE_BANK);
      this.methodsCache = { at: Date.now(), list };
      return list;
    } catch (err) {
      this.logger.error(`Chapa methods failed: ${String(err)}`);
      if (chapaRefusedUs(err)) {
        this.alertAdminsChapaRefused(err);
        throw new ServiceUnavailableException(PAYMENTS_PAUSED);
      }
      if (this.methodsCache) return this.methodsCache.list;
      throw new BadGatewayException("Couldn't load payment options. Please try again.");
    }
  }

  /** Tells the admins in Telegram (at most hourly) that Chapa refuses our key; never throws. */
  private alertAdminsChapaRefused(err: ChapaError) {
    if (Date.now() - this.authAlertAt < AUTH_ALERT_EVERY_MS) return;
    this.authAlertAt = Date.now();
    const text =
      `Chapa is refusing our key (HTTP ${err.status}${err.code ? `, ${err.code}` : ""}). Payments are failing; ` +
      `people see "payments are paused". Check the Chapa dashboard / CHAPA_SECRET_KEY.`;
    this.tellAdmins(text);
  }

  /** A plain message to every admin's chat; never throws. */
  private tellAdmins(text: string) {
    for (const id of this.env.ADMIN_TELEGRAM_IDS) {
      void this.bot.send({ telegramId: BigInt(id) }, { text }).catch((e: unknown) => this.logger.warn(`payments message to admin ${id} failed: ${String(e)}`));
    }
  }

  async checkout(user: User, req: CheckoutRequest): Promise<CheckoutResponse> {
    if (!this.chapa) throw new ServiceUnavailableException("Payments are not available right now");
    const now = new Date();
    const active = user.planExpiresAt !== null && user.planExpiresAt > now && (user.plan === "pro" || user.plan === "career");
    if (active && PLAN_RANK[user.plan as "pro" | "career"] > PLAN_RANK[req.plan]) {
      throw new ConflictException(`You already have ${PLAN_NAME[user.plan as "career"]} until ${user.planExpiresAt!.toISOString().slice(0, 10)}`);
    }
    const pay = await this.payWith(req);
    const amount = resolvePrices(await this.settings.get())[req.plan][req.period];
    const payment = await this.prisma.payment.create({
      data: { userId: user.id, plan: req.plan, period: req.period, amount, provider: "chapa", paymentVia: pay.method, source: req.source ?? null },
    });
    return this.startCharge(user, payment, pay.phone, req.back);
  }

  /** Buy a CV pack. With cvId, one of its credits unlocks that (locked) CV once paid. */
  async checkoutPack(user: User, req: PackCheckoutRequest): Promise<CheckoutResponse> {
    if (!this.chapa) throw new ServiceUnavailableException("Payments are not available right now");
    if (req.cvId) {
      const cv = await this.prisma.cvDocument.findUnique({ where: { id: req.cvId } });
      if (!cv || cv.deletedAt || cv.userId !== user.id) throw new NotFoundException("CV not found");
    }
    const pay = await this.payWith(req);
    const amount = resolveCvPackPrices(await this.settings.get())[req.pack];
    const payment = await this.prisma.payment.create({
      data: { userId: user.id, plan: req.pack, period: "one_time", amount, cvDocumentId: req.cvId ?? null, provider: "chapa", paymentVia: pay.method, source: req.source ?? null },
    });
    return this.startCharge(user, payment, pay.phone, req.back);
  }

  /** Checks the wallet (one Chapa offers) and the phone number before anything is created. "Bank or card" needs no phone. */
  private async payWith(req: PayWith): Promise<{ method: string; phone: string | null }> {
    if (req.method === HOSTED_METHOD) return { method: HOSTED_METHOD, phone: normalizePhone(req.phone ?? "") };
    const methods = await this.methods();
    const method = methods.find((m) => m.id === req.method);
    if (method?.page) return { method: `${HOSTED_METHOD}:${method.id}`, phone: normalizePhone(req.phone ?? "") };
    const phone = normalizePhone(req.phone);
    if (!phone) throw new BadRequestException("Enter the phone number registered with your wallet, like 0912345678.");
    if (!method) throw new BadRequestException("That payment option isn't available. Please pick another.");
    if (method.id === "mpesa" && !phone.startsWith("07")) throw new BadRequestException("M-Pesa numbers start with 07.");
    return { method: method.id, phone };
  }

  /**
   * Asks Chapa to send the payment prompt to their phone, or (Bank or card) for its payment page. The Mini App
   * then polls getPayment until it's settled.
   */
  private async startCharge(user: User, payment: Payment, phone: string | null, back?: string): Promise<CheckoutResponse> {
    try {
      if (isHostedVia(payment.paymentVia)) {
        const bank = payment.paymentVia!.slice(HOSTED_METHOD.length + 1);
        const reference = merchantReference(payment.id);
        const page = await this.chapa!.hosted({
          amountCents: toCents(payment.amount),
          reference,
          idempotencyKey: payment.id,
          firstName: user.firstName,
          lastName: user.lastName,
          phone,
          callbackUrl: new URL("/billing/chapa/webhook", this.env.PUBLIC_API_URL).toString(),
          returnUrl: new URL(`/billing/done?payment=${payment.id}${back ? `&back=${encodeURIComponent(back)}` : ""}`, this.env.WEB_APP_URL).toString(),
          title: "Gursha Jobs",
          description: describe(payment),
          methods: bank ? [bank] : undefined,
        });
        // Chapa gives no reference for its page: we look the payment up by ours.
        await this.prisma.payment.update({ where: { id: payment.id }, data: { providerTxnId: reference } });
        this.logger.log(`checkout page ${payment.id} user=${payment.userId} ${payment.plan}/${payment.period} ${payment.amount} ETB`);
        return { paymentId: payment.id, auth: "redirect", url: page.checkoutUrl };
      }
      if (!phone) throw new BadRequestException("Enter the phone number registered with your wallet.");
      const charge = await this.chapa!.charge({
        method: payment.paymentVia!,
        amountCents: toCents(payment.amount),
        phone,
        reference: merchantReference(payment.id),
        idempotencyKey: payment.id,
        firstName: user.firstName,
        lastName: user.lastName,
        callbackUrl: new URL("/billing/chapa/webhook", this.env.PUBLIC_API_URL).toString(),
      });
      await this.prisma.payment.update({ where: { id: payment.id }, data: { providerTxnId: charge.chapaReference } });
      this.logger.log(`charge ${payment.id} user=${payment.userId} ${payment.plan}/${payment.period} ${payment.amount} ETB via ${payment.paymentVia} (${charge.authType})`);
      return { paymentId: payment.id, auth: charge.authType === "OTP" ? "otp" : "ussd" };
    } catch (err) {
      const message = err instanceof ChapaError ? `${err.message} [${err.code ?? err.status}${err.requestId ? ` ${err.requestId}` : ""}]` : String(err);
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: "failed", error: message.slice(0, 500) } });
      this.logger.error(`charge failed ${payment.id}: ${message}`);
      if (err instanceof BadRequestException) throw err;
      if (chapaRefusedUs(err)) {
        this.alertAdminsChapaRefused(err);
        throw new ServiceUnavailableException(PAYMENTS_PAUSED);
      }
      // Chapa's 4xx messages are about what was entered (number, amount): show them. Anything else: a plain retry message.
      const said = err instanceof ChapaError && err.status >= 400 && err.status < 500 ? chapaUserMessage(err) : null;
      if (said) throw new BadRequestException(said);
      throw new BadGatewayException("Couldn't start the payment. Please try again in a minute.");
    }
  }

  /** The OTP some wallets send instead of a prompt. Never logged or stored. */
  async submitOtp(user: User, id: string, otp: string): Promise<PaymentDto> {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException("Payment not found");
    if (payment.userId !== user.id) throw new ForbiddenException();
    if (payment.status !== "pending" || !payment.providerTxnId || !this.chapa) return toDto(payment);
    try {
      await this.chapa.validate({ reference: payment.providerTxnId, method: payment.paymentVia ?? "", otp });
    } catch (err) {
      if (err instanceof ChapaError && err.status >= 400 && err.status < 500) throw new BadRequestException("That code didn't work. Check it and try again.");
      throw new BadGatewayException("Couldn't check the code. Please try again.");
    }
    this.lastVerify.delete(id);
    return toDto((await this.verify(id)) ?? payment);
  }

  /** The payment as the Mini App sees it; checks with Chapa while it's still pending. */
  async getPayment(user: User, id: string): Promise<PaymentDto> {
    let payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException("Payment not found");
    if (payment.userId !== user.id) throw new ForbiddenException();
    if (payment.status === "pending") payment = (await this.verify(id)) ?? payment;
    return toDto(payment);
  }

  /**
   * Chapa's webhook. Only a correctly signed one (x-chapa-signature, HMAC-SHA256 of the body with
   * CHAPA_WEBHOOK_SECRET) is acted on, and even then it only says which payment to look at: Chapa's
   * verify API decides. Never throws.
   */
  async handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>): Promise<void> {
    if (!this.chapa) return;
    const secret = this.env.CHAPA_WEBHOOK_SECRET;
    if (!secret || !rawBody || !chapaSignatureValid(rawBody, headers["x-chapa-signature"], secret)) {
      this.logger.warn(`Chapa webhook ignored: ${secret ? "bad or missing signature" : "CHAPA_WEBHOOK_SECRET not set"}`);
      return;
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    if (body.webhook_type !== undefined && body.webhook_type !== "payment") return;
    const chapaRef = typeof body.chapa_reference === "string" ? body.chapa_reference : null;
    const ours = typeof body.merchant_reference === "string" ? body.merchant_reference : null;
    if (!chapaRef && !ours) return;
    // Wallet charges are stored under Chapa's reference; "Bank or card" payments under ours.
    const refs = [chapaRef, ours].filter((r): r is string => !!r);
    const payment = await this.prisma.payment.findFirst({ where: { provider: "chapa", providerTxnId: { in: refs } } });
    if (!payment || (ours && merchantReference(payment.id) !== ours)) {
      this.logger.warn(`Chapa webhook for an unknown payment: ${chapaRef ?? ours}`);
      return;
    }
    this.lastVerify.delete(payment.id);
    if (payment.status === "failed" || payment.status === "cancelled") {
      // Closed here already, but the money may have come after all.
      await this.settle(payment.id).catch((err: unknown) => this.logger.error(`webhook settle ${payment.id} failed: ${String(err)}`));
      return;
    }
    await this.verify(payment.id).catch((err: unknown) => this.logger.error(`webhook verify ${payment.id} failed: ${String(err)}`));
  }

  /**
   * Asks Chapa for the payment's state and applies it. Idempotent: the pending → paid switch is a
   * conditional update, so concurrent webhook/poll calls activate a plan exactly once. Returns the row.
   */
  async verify(id: string): Promise<Payment | null> {
    if (!this.chapa) return null;
    const last = this.lastVerify.get(id) ?? 0;
    if (Date.now() - last < VERIFY_GAP_MS) return null;
    this.lastVerify.set(id, Date.now());

    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment || payment.status !== "pending") return payment;
    if (payment.provider !== "chapa" || !payment.providerTxnId) {
      // Old SantimPay checkouts (and charges that never reached Chapa) can't complete any more.
      if (Date.now() - payment.createdAt.getTime() > ABANDON_AFTER_MS) {
        return this.prisma.payment.update({ where: { id }, data: { status: "failed", error: "abandoned" } });
      }
      return payment;
    }

    const unknown: ChapaPayment = { status: "PENDING", amount: null, currency: null, paymentMethod: null, merchantReference: null, chapaReference: null, reason: null };
    let remote: ChapaPayment;
    try {
      remote = await this.chapa.verify(payment.providerTxnId);
    } catch (err) {
      if (err instanceof ChapaError && err.status === 404) remote = unknown;
      else throw err;
    }
    let state = chapaState(remote.status);
    const hosted = isHostedVia(payment.paymentVia);
    // USSD: Chapa may only settle the payment once asked to check it (its docs: poll validate after the prompt).
    if (state === "pending" && !hosted) {
      const nudged = await this.chapa.validate({ reference: payment.providerTxnId, method: payment.paymentVia ?? "" }).catch(() => null);
      if (nudged && chapaState(nudged) !== "pending") {
        remote = await this.chapa.verify(payment.providerTxnId).catch(() => remote);
        state = chapaState(remote.status);
      }
    }

    if (state === "pending") {
      // Chapa's page stays open for a day; people may take a while on it.
      if (Date.now() - payment.createdAt.getTime() > (hosted ? HOSTED_ABANDON_AFTER_MS : ABANDON_AFTER_MS)) {
        return this.prisma.payment.update({ where: { id }, data: { status: "failed", error: failureMessage("failed", "expired") } });
      }
      return payment;
    }
    if (state === "failed" || state === "cancelled") {
      await this.prisma.payment.updateMany({ where: { id, status: "pending" }, data: { status: state, error: failureMessage(state, remote.reason) } });
      this.logger.log(`payment ${id} ${state}: ${remote.reason ?? "no reason given"}`);
      return this.prisma.payment.findUnique({ where: { id } });
    }
    const wrongCurrency = !!remote.currency && remote.currency.toUpperCase() !== "ETB";
    if (wrongCurrency || !amountCovers(payment.amount, remote.amount)) {
      this.logger.error(`payment ${id}: amount mismatch (expected ${payment.amount} ETB, got ${String(remote.amount)} cents ${remote.currency ?? ""})`);
      await this.prisma.payment.updateMany({ where: { id, status: "pending" }, data: { status: "failed", error: "amount_mismatch" } });
      return this.prisma.payment.findUnique({ where: { id } });
    }
    if (hosted && remote.paymentMethod) {
      // Keep how they actually paid on Chapa's page (cbebank, telebirr, card…).
      await this.prisma.payment.update({ where: { id }, data: { paymentVia: `${HOSTED_METHOD}:${remote.paymentMethod}`.slice(0, 60) } }).catch(() => undefined);
    }
    return this.activate(payment);
  }

  private async activate(payment: Payment): Promise<Payment> {
    if ((CV_PACKS as readonly string[]).includes(payment.plan)) return this.activatePack(payment);
    if ((CV_PRODUCTS as readonly string[]).includes(payment.plan)) return this.activateCv(payment);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { status: "paid", paidAt: now, error: null } });
      if (claimed.count === 0) return null; // another request activated it
      const user = await tx.user.findUniqueOrThrow({ where: { id: payment.userId } });
      const { start, end } = nextPlanPeriod(user, { plan: payment.plan as "pro" | "career", period: payment.period as "week" }, now);
      await tx.user.update({ where: { id: user.id }, data: { plan: payment.plan, planExpiresAt: end } });
      // Touching preferences makes the worker re-run its backfill: premium jobs locked so far get sent.
      await tx.userPreferences.updateMany({ where: { userId: user.id }, data: { updatedAt: now } });
      await this.creators.recordEarning(tx, payment, now);
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { periodStart: start, periodEnd: end },
      });
      return { user, updated, end };
    });
    if (!result) return (await this.prisma.payment.findUnique({ where: { id: payment.id } }))!;

    this.logger.log(`payment ${payment.id} paid: user=${payment.userId} ${payment.plan} until ${result.end.toISOString()}`);
    // CVs made while on free (watermarked) that the new plan covers are unlocked now.
    const unlocked = await this.cvs.unlockWithPlan(payment.userId).catch((err: unknown) => {
      this.logger.warn(`unlocking CVs after payment ${payment.id} failed: ${String(err)}`);
      return 0;
    });
    if (unlocked) this.logger.log(`payment ${payment.id}: unlocked ${unlocked} CV(s) with the plan`);
    const limits = resolveLimits(payment.plan as "pro" | "career", await this.settings.get());
    await this.bot
      .sendPlanActivated(result.user, PLAN_NAME[payment.plan as "pro" | "career"], result.end, limits)
      .catch((err: unknown) => this.logger.warn(`plan activated message failed: ${String(err)}`));
    return result.updated;
  }

  /** A paid CV pack: credits are added; if bought for a locked CV, one credit unlocks it and the clean PDF is sent. */
  private async activatePack(payment: Payment): Promise<Payment> {
    const now = new Date();
    const pack = CV_PACK_CONTENTS[payment.plan as CvPackId];
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { status: "paid", paidAt: now, error: null } });
      if (claimed.count === 0) return null;
      await tx.user.update({ where: { id: payment.userId }, data: { cvNewCredits: { increment: pack.newCvs }, cvTailorCredits: { increment: pack.tailored } } });
      await this.creators.recordEarning(tx, payment, now);
      let unlockedCv: string | null = null;
      if (payment.cvDocumentId) {
        const cv = await tx.cvDocument.findFirst({ where: { id: payment.cvDocumentId, userId: payment.userId, charge: "locked", deletedAt: null } });
        if (cv) {
          const column = cv.lockedProduct === "cv_tailor" ? "cvTailorCredits" : "cvNewCredits";
          await tx.user.update({ where: { id: payment.userId }, data: { [column]: { decrement: 1 } } });
          await tx.cvDocument.update({ where: { id: cv.id }, data: { charge: "credit", lockedProduct: null, unlockedAt: now } });
          unlockedCv = cv.id;
        }
      }
      const updated = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      return { updated, unlockedCv };
    });
    if (!result) return (await this.prisma.payment.findUnique({ where: { id: payment.id } }))!;
    this.logger.log(`payment ${payment.id} paid: user=${payment.userId} ${payment.plan}${result.unlockedCv ? ` unlocked CV ${result.unlockedCv}` : ""}`);
    const user = await this.prisma.user.findUnique({ where: { id: payment.userId } });
    if (user) {
      await this.bot
        .send(user, {
          text: `<b>Your ${pack.name} CV pack is ready</b>\n\n${pack.newCvs} new or improved CVs and ${pack.tailored} tailored CVs. They never expire.`,
        })
        .catch((err: unknown) => this.logger.warn(`pack message failed: ${String(err)}`));
      if (result.unlockedCv) await this.cvs.sendPdf(user, result.unlockedCv).catch((err: unknown) => this.logger.warn(`unlocked CV PDF not sent: ${String(err)}`));
    }
    return result.updated;
  }

  /** (Old single-CV payments.) A paid CV unlock: the CV loses its watermark and the clean PDF goes to the person's chat. */
  private async activateCv(payment: Payment): Promise<Payment> {
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { status: "paid", paidAt: now, error: null } });
      if (claimed.count === 0) return null;
      if (payment.cvDocumentId) {
        await tx.cvDocument.updateMany({
          where: { id: payment.cvDocumentId, userId: payment.userId, charge: "locked" },
          data: { charge: "purchase", lockedProduct: null, unlockedAt: now },
        });
      }
      await this.creators.recordEarning(tx, payment, now);
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    });
    if (!updated) return (await this.prisma.payment.findUnique({ where: { id: payment.id } }))!;
    this.logger.log(`payment ${payment.id} paid: user=${payment.userId} unlocked CV ${payment.cvDocumentId}`);
    if (payment.cvDocumentId) {
      const user = await this.prisma.user.findUnique({ where: { id: payment.userId }, select: { id: true, telegramId: true } });
      if (user) await this.cvs.sendPdf(user, payment.cvDocumentId).catch((err: unknown) => this.logger.warn(`unlocked CV PDF not sent: ${String(err)}`));
    }
    return updated;
  }
}

/** What Chapa's page says they're paying for. */
function describe(p: Payment): string {
  if ((CV_PACKS as readonly string[]).includes(p.plan)) return `${CV_PACK_CONTENTS[p.plan as CvPackId].name} CV pack`;
  const plan = PLAN_NAME[p.plan as "pro" | "career"] ?? p.plan;
  return p.period === "quarter" ? `${plan}, 3 months` : `${plan}, 1 month`;
}

function toDto(p: Payment): PaymentDto {
  return {
    id: p.id,
    plan: p.plan as PaymentDto["plan"],
    period: p.period as PaymentDto["period"],
    amount: p.amount,
    status: p.status as PaymentDto["status"],
    periodEnd: p.periodEnd?.toISOString() ?? null,
    // Only our own wording (failureMessage) reaches people; Chapa's codes and request ids stay in the row.
    error: p.status === "failed" || p.status === "cancelled" ? (p.error && /^(The|There|That)\b/.test(p.error) ? p.error : "The payment didn't go through.") : null,
  };
}
