import { Module } from "@nestjs/common";
import { BotModule } from "../bot/bot.module";
import { TaxonomyModule } from "../taxonomy/taxonomy.module";
import { UsersModule } from "../users/users.module";
import { AdminController } from "./admin.controller";
import { SlideBackgroundsController } from "./slide-backgrounds.controller";
import { AdminAnalyticsService } from "./admin-analytics.service";
import { AdminBroadcastService } from "./admin-broadcast.service";
import { AdminWinbackService } from "./admin-winback.service";
import { AdminGuard } from "./admin.guard";
import { AdminUsersService } from "./admin-users.service";
import { AdminService } from "./admin.service";

@Module({
  imports: [UsersModule, TaxonomyModule, BotModule],
  controllers: [AdminController, SlideBackgroundsController],
  providers: [AdminService, AdminAnalyticsService, AdminUsersService, AdminBroadcastService, AdminWinbackService, AdminGuard],
})
export class AdminModule {}
