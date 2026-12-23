import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import type { PaymentCheckDto, SettleOutcome } from "@ethio/shared";
import { AdminGuard } from "../admin/admin.guard";
import { AuthGuard } from "../auth/auth.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { BillingService } from "./billing.service";

const checkSchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });

/** Admin → Payments check: Chapa's payments next to ours, and recording one that came late. */
@Controller("admin/payments")
@UseGuards(AuthGuard, AdminGuard)
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class AdminPaymentsController {
  constructor(private readonly billing: BillingService) {}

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
