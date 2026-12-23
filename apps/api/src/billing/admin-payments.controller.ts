import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { ADMIN_PAYMENT_RANGES, ADMIN_PAYMENT_STATUS_FILTERS, type AdminPaymentsPage, type PaymentCheckDto, type SettleOutcome } from "@ethio/shared";
import { AdminGuard } from "../admin/admin.guard";
import { AuthGuard } from "../auth/auth.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AdminPaymentsService } from "./admin-payments.service";
import { BillingService } from "./billing.service";

const checkSchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });

const listSchema = z.object({
  status: z.enum(ADMIN_PAYMENT_STATUS_FILTERS).default("all"),
  range: z.enum(ADMIN_PAYMENT_RANGES).default("30d"),
  cursor: z.string().max(200).optional(),
});

/** Admin → Payments: who paid and whose payment failed. Payments check: Chapa's payments next to ours, and recording one that came late. */
@Controller("admin/payments")
@UseGuards(AuthGuard, AdminGuard)
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class AdminPaymentsController {
  constructor(
    private readonly billing: BillingService,
    private readonly payments: AdminPaymentsService,
  ) {}

  /** Every checkout, newest first. More generous limit: the page scrolls and has filters. */
  @Get()
  @Throttle({ default: { ttl: 60_000, limit: 90 } })
  list(@Query(new ZodValidationPipe(listSchema)) q: z.infer<typeof listSchema>): Promise<AdminPaymentsPage> {
    return this.payments.list(q);
  }

  @Get("check")
  check(@Query(new ZodValidationPipe(checkSchema)) q: z.infer<typeof checkSchema>): Promise<PaymentCheckDto> {
    return this.billing.checkPayments(q.days);
  }

  /** Asks Chapa first; records the payment only if the money really came. */
  @Post(":id/settle")
  @HttpCode(200)
  async settle(@Param("id", ParseUUIDPipe) id: string): Promise<{ outcome: SettleOutcome }> {
    return { outcome: await this.billing.settle(id) };
  }
}
