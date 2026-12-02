import { Module } from "@nestjs/common";
import { AdminGuard } from "../admin/admin.guard";
import { UsersModule } from "../users/users.module";
import { AdminCreatorsController, MyCreatorController } from "./creators.controller";
import { CreatorsService } from "./creators.service";

@Module({
  imports: [UsersModule],
  controllers: [MyCreatorController, AdminCreatorsController],
  providers: [CreatorsService, AdminGuard],
  exports: [CreatorsService],
})
export class CreatorsModule {}
