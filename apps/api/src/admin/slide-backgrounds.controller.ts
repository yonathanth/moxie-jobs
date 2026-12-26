import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { DAILY_PICK_GROUPS, type DailyPickGroup } from "@ethio/shared";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AdminService } from "./admin.service";

/** The daily slides' photos, read by the web app's slide renderer (/og/slide/…). Public: just pictures. */
@Controller("public")
export class SlideBackgroundsController {
  constructor(private readonly admin: AdminService) {}

  @Get("slide-backgrounds/:group")
  async get(@Param("group", new ZodValidationPipe(z.enum(DAILY_PICK_GROUPS))) group: DailyPickGroup, @Res() res: Response): Promise<void> {
    send(res, await this.admin.slideBackground(group), "public, max-age=60");
  }

  /** A photo uploaded to the bank for the opening and closing slides; its picture never changes. */
  @Get("slide-photos/:id")
  async photo(@Param("id", new ParseUUIDPipe()) id: string, @Res() res: Response): Promise<void> {
    send(res, await this.admin.slidePhoto(id), "public, max-age=86400");
  }
}

function send(res: Response, img: Buffer | null, cache: string): void {
  if (!img) throw new NotFoundException();
  res.setHeader("Content-Type", "image/jpeg");
  res.setHeader("Cache-Control", cache);
  // helmet's default (same-origin) stops the admin page on the web app's domain from showing it.
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.end(img);
}
