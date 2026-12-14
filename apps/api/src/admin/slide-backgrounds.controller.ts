import { Controller, Get, NotFoundException, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { DAILY_PICK_GROUPS, type DailyPickGroup } from "@ethio/shared";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AdminService } from "./admin.service";

/** The daily slides' background photos, read by the web app's slide renderer (/og/slide/job). Public: just a picture. */
@Controller("public/slide-backgrounds")
export class SlideBackgroundsController {
  constructor(private readonly admin: AdminService) {}

  @Get(":group")
  async get(@Param("group", new ZodValidationPipe(z.enum(DAILY_PICK_GROUPS))) group: DailyPickGroup, @Res() res: Response): Promise<void> {
    const img = await this.admin.slideBackground(group);
    if (!img) throw new NotFoundException();
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=60");
    // helmet's default (same-origin) stops the admin page on the web app's domain from showing it.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.end(img);
  }
}
