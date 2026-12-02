import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import type { User } from "@ethio/db";
import {
  creatorCreateSchema,
  creatorPatchSchema,
  creatorPayoutSchema,
  type AdminCreatorDetail,
  type AdminCreatorRow,
  type CreatorCreate,
  type CreatorPatch,
  type CreatorPayoutRequest,
  type MyCreatorDto,
} from "@ethio/shared";
import { AuthGuard, CurrentUser } from "../auth/auth.guard";
import { AdminGuard } from "../admin/admin.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { CreatorsService } from "./creators.service";

/** A creator's own stats (Profile → Creator). Totals only, never who joined. */
@Controller("me/creator")
@UseGuards(AuthGuard)
export class MyCreatorController {
  constructor(private readonly creators: CreatorsService) {}

  @Get()
  mine(@CurrentUser() user: User): Promise<MyCreatorDto> {
    return this.creators.mine(user);
  }
}

/** Admin → Creators: links, profit share, payouts. */
@Controller("admin/creators")
@UseGuards(AuthGuard, AdminGuard)
export class AdminCreatorsController {
  constructor(private readonly creators: CreatorsService) {}

  @Get()
  list(): Promise<AdminCreatorRow[]> {
    return this.creators.list();
  }

  @Post()
  create(@CurrentUser() admin: User, @Body(new ZodValidationPipe(creatorCreateSchema)) body: CreatorCreate): Promise<AdminCreatorDetail> {
    return this.creators.create(body, admin);
  }

  @Get(":id")
  detail(@Param("id", new ParseUUIDPipe()) id: string): Promise<AdminCreatorDetail> {
    return this.creators.detail(id);
  }

  @Patch(":id")
  update(
    @CurrentUser() admin: User,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(creatorPatchSchema)) body: CreatorPatch,
  ): Promise<AdminCreatorDetail> {
    return this.creators.update(id, body, admin);
  }

  @Post(":id/payouts")
  payout(
    @CurrentUser() admin: User,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(creatorPayoutSchema)) body: CreatorPayoutRequest,
  ): Promise<AdminCreatorDetail> {
    return this.creators.addPayout(id, body, admin);
  }
}
