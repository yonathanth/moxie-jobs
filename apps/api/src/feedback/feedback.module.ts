import { Module } from "@nestjs/common";
import { AdminGuard } from "../admin/admin.guard";
import { UsersModule } from "../users/users.module";
import { AdminFeedbackController, MyFeedbackController } from "./feedback.controller";
import { FeedbackService } from "./feedback.service";

/** Star ratings and questions with choices: the Mini App pop-up and Admin → Feedback. */
@Module({
  imports: [UsersModule],
  controllers: [MyFeedbackController, AdminFeedbackController],
  providers: [FeedbackService, AdminGuard],
})
export class FeedbackModule {}
