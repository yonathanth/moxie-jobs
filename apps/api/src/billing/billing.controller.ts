import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards, type RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import type { User } from "@ethio/db";
import { CV_PACKS, PAID_PLANS, SOLD_PERIODS, TRACKING_TAG, type CheckoutResponse, type PayMethodDto, type PaymentDto, type PricingDto } from "@ethio/shared";
import { AuthGuard, CurrentUser } from "../auth/auth.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { BillingService } from "./billing.service";

// Weekly plans are no longer sold.
// How they pay: a Chapa method id and the phone registered with it (checked again in the service).
const payWith = { method: z.string().trim().min(1).max(40), phone: z.string().trim().max(20).default(""), source: z.string().regex(TRACKING_TAG).optional(), back: z.string().regex(/^[a-z0-9_-]{1,64}$/i).optional() }; // phone: optional on Chapa's page
const checkoutSchema = z.object({ plan: z.enum(PAID_PLANS), period: z.enum(SOLD_PERIODS), ...payWith }).strict();
const packCheckoutSchema = z.object({ pack: z.enum(CV_PACKS), cvId: z.uuid().optional(), ...payWith }).strict();
const otpSchema = z.object({ otp: z.string().trim().regex(/^\d{4,8}$/, "Enter the code you received") }).strict();

@Controller("billing")
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** Prices and what each plan includes (public: the landing page can show it too). */
  @Get("plans")
  plans(): Promise<PricingDto> {
    return this.billing.pricing();
  }

  /** Wallets and banks people can pay with (from Chapa). */
  @Get("methods")
  @UseGuards(AuthGuard)
  methods(): Promise<PayMethodDto[]> {
    return this.billing.methods();
  }

  /** Starts a plan payment: Chapa sends a prompt to their phone; the Mini App then polls the payment. */
  @Post("checkout")
  @UseGuards(AuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  checkout(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(checkoutSchema)) body: z.infer<typeof checkoutSchema>,
  ): Promise<CheckoutResponse> {
    return this.billing.checkout(user, body);
  }

  /** Buy a CV pack (credits); with cvId, a credit unlocks that CV as soon as it's paid. */
  @Post("packs/checkout")
  @UseGuards(AuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  checkoutPack(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(packCheckoutSchema)) body: z.infer<typeof packCheckoutSchema>,
  ): Promise<CheckoutResponse> {
    return this.billing.checkoutPack(user, body);
  }

  /** The code some wallets send instead of a prompt. */
  @Post("payments/:id/otp")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  otp(
    @CurrentUser() user: User,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(otpSchema)) body: z.infer<typeof otpSchema>,
  ): Promise<PaymentDto> {
    return this.billing.submitOtp(user, id, body.otp);
  }

  @Get("payments/:id")
  @UseGuards(AuthGuard)
  payment(@CurrentUser() user: User, @Param("id", new ParseUUIDPipe()) id: string): Promise<PaymentDto> {
    return this.billing.getPayment(user, id);
  }

  /** Chapa's webhook. Always 200 (so Chapa stops retrying); only a signed one is acted on, and Chapa's verify API decides. */
  @Post("chapa/webhook")
  @HttpCode(200)
  async chapaWebhook(@Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string | string[] | undefined>): Promise<{ ok: true }> {
    await this.billing.handleWebhook(req.rawBody, headers);
    return { ok: true };
  }
}
