import { Module } from "@nestjs/common";
import { BotModule } from "../bot/bot.module";
import { CreatorsModule } from "../creators/creators.module";
import { CvModule } from "../cv/cv.module";
import { UsersModule } from "../users/users.module";
import { AdminGuard } from "../admin/admin.guard";
import { AdminPaymentsController } from "./admin-payments.controller";
import { AdminPaymentsService } from "./admin-payments.service";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";

@Module({
  imports: [BotModule, UsersModule, CvModule, CreatorsModule],
  controllers: [BillingController, AdminPaymentsController],
  providers: [BillingService, AdminPaymentsService, AdminGuard],
})
export class BillingModule {}
