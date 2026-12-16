import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import type { CvDocument, Prisma, User } from "@ethio/db";
import {
  cvPacks,
  effectivePlan,
  resolveLimits,
  type CvContent,
  type CvDetailDto,
  type CvGenerateRequest,
  type CvGenerateResponse,
  type CvJobRequirements,
  type CvPolishResponse,
  type CvPolishTarget,
  type CvReviewTip,
  type CvListDto,
  type CvQuotaDto,
  type CvSummaryDto,
  type CvTemplateDto,
} from "@ethio/shared";
import { BotService } from "../bot/bot.service";
import { escapeHtml } from "../bot/bot.messages";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { aiAccess, allowanceLeft, cvAsText, DEFAULT_CV_TEMPLATE, PACK_AI_PER_CV, cvTitle, decideCharge, jobDescriptionFor, pastedJobTitle, planUnlocks, toPlainContent } from "./cv.rules";
import { GomoxieClient } from "./gomoxie.client";

const DAY = 24 * 3_600_000;

/** Every CV made or edited here: GoMoxie's partner boost mode at a high writing intensity (user decision 2026-12-14). */
const ENGINE_BOOST = { boost: true, enhancementLevel: 0.9 } as const;

export class PaywallException extends HttpException {
  constructor(message: string) {
    super({ statusCode: 402, code: "PAYMENT_REQUIRED", message }, HttpStatus.PAYMENT_REQUIRED);
  }
}

@Injectable()
export class CvService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly engine: GomoxieClient,
    private readonly bot: BotService,
  ) {}

  /* ---------- reading ---------- */

  async quota(user: User): Promise<CvQuotaDto> {
    const settings = await this.settings.get();
    const plan = effectivePlan(user, settings);
    const limits = resolveLimits(plan, settings);
    const { used, tasterUsed, unpaidCount } = await this.usage(user.id);
    return {
      plan,
      packs: cvPacks(settings),
      credits: { new: user.cvNewCredits, tailor: user.cvTailorCredits },
      newLeft: allowanceLeft(limits.cvNewPerMonth, used.new),
      tailorLeft: allowanceLeft(limits.cvTailorPerMonth, used.tailor),
      freeTailoringAvailable: !tasterUsed,
      unpaidCount,
      unpaidCap: settings.unpaidCvCap,
    };
  }

  private async usage(userId: string) {
    const since = new Date(Date.now() - 30 * DAY);
    const [planNew, planTailor, taster, unpaidCount] = await Promise.all([
      this.prisma.cvDocument.count({ where: { userId, charge: "plan", flow: { in: ["create", "improve"] }, OR: [{ createdAt: { gte: since } }, { unlockedAt: { gte: since } }] } }),
      this.prisma.cvDocument.count({ where: { userId, charge: "plan", flow: "tailor", OR: [{ createdAt: { gte: since } }, { unlockedAt: { gte: since } }] } }),
      this.prisma.cvDocument.count({ where: { userId, charge: "taster" } }),
      this.prisma.cvDocument.count({ where: { userId, charge: "locked", deletedAt: null } }),
    ]);
    return { used: { new: planNew, tailor: planTailor }, tasterUsed: taster > 0, unpaidCount };
  }

  /**
   * Locked CVs the plan covers now (after an upgrade, or a new month's allowance)
   * are unlocked from it: no watermark, PDF download. Returns how many.
   */
  async unlockWithPlan(userId: string): Promise<number> {
    const locked = await this.prisma.cvDocument.findMany({
      where: { userId, charge: "locked", deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, lockedProduct: true },
    });
    if (locked.length === 0) return 0;
    const [user, settings, { used }] = await Promise.all([this.prisma.user.findUniqueOrThrow({ where: { id: userId } }), this.settings.get(), this.usage(userId)]);
    const limits = resolveLimits(effectivePlan(user, settings), settings);
    const ids = planUnlocks(locked.map((d) => ({ id: d.id, product: d.lockedProduct })), limits, used);
    if (ids.length === 0) return 0;
    const res = await this.prisma.cvDocument.updateMany({
      where: { id: { in: ids }, charge: "locked" },
      data: { charge: "plan", lockedProduct: null, unlockedAt: new Date() },
    });
    return res.count;
  }

  /**
   * People who made a new CV before "first CV free" (it was locked) get one locked new CV unlocked free:
   * `preferId` when it qualifies (the one they opened), else their latest. One per person, ever.
   * Serialised per person with an advisory lock so two requests can't both unlock one.
   */
  async unlockFirstFree(userId: string, preferId?: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cv-free:${userId}`}))`;
      if ((await tx.cvDocument.count({ where: { userId, charge: "free_base" } })) > 0) return false;
      const where = { userId, charge: "locked", lockedProduct: "cv_new", deletedAt: null };
      const doc =
        (preferId ? await tx.cvDocument.findFirst({ where: { ...where, id: preferId }, select: { id: true } }) : null) ??
        (await tx.cvDocument.findFirst({ where, orderBy: { createdAt: "desc" }, select: { id: true } }));
      if (!doc) return false;
      await tx.cvDocument.update({ where: { id: doc.id }, data: { charge: "free_base", lockedProduct: null, unlockedAt: new Date() } });
      return true;
    });
  }

  async list(user: User): Promise<CvListDto> {
    await this.unlockFirstFree(user.id);
    await this.unlockWithPlan(user.id);
    const [docs, quota] = await Promise.all([
      this.prisma.cvDocument.findMany({ where: { userId: user.id, deletedAt: null }, orderBy: { updatedAt: "desc" }, take: 100 }),
      this.quota(user),
    ]);
    const jobs = await this.jobTitles(docs.map((d) => d.jobId));
    return { items: docs.map((d) => this.summary(d, jobs)), quota };
  }

  async get(user: User, id: string): Promise<CvDetailDto> {
    let doc = await this.owned(user, id);
    if (doc.charge === "locked" && ((await this.unlockFirstFree(user.id, id)) || (await this.unlockWithPlan(user.id)) > 0)) doc = await this.owned(user, id);
    const settings = await this.settings.get();
    return this.detail(doc, user, await this.jobTitles([doc.jobId]), this.paidPlan(user, settings));
  }

  /** Unlocks a locked CV with one pack credit of its kind, then sends the clean PDF. */
  async unlockWithCredit(user: User, id: string): Promise<CvDetailDto> {
    const doc = await this.owned(user, id);
    if (doc.charge !== "locked") throw new BadRequestException("This CV is already unlocked");
    const column = doc.lockedProduct === "cv_tailor" ? "cvTailorCredits" : "cvNewCredits";
    const unlocked = await this.prisma.$transaction(async (tx) => {
      const spent = await tx.user.updateMany({ where: { id: user.id, [column]: { gt: 0 } }, data: { [column]: { decrement: 1 } } });
      if (spent.count === 0) return null;
      return tx.cvDocument.update({ where: { id: doc.id }, data: { charge: "credit", lockedProduct: null, unlockedAt: new Date() } });
    });
    if (!unlocked) throw new PaywallException("No CV credits left. Get a CV pack to unlock it.");
    await this.sendPdf(user, doc.id).catch(() => undefined);
    const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const settings = await this.settings.get();
    return this.detail(unlocked, fresh, await this.jobTitles([unlocked.jobId]), this.paidPlan(fresh, settings));
  }

  /** Paid plans (and the beta) get AI on every CV, unmetered. */
  private paidPlan(user: User, settings: Awaited<ReturnType<SettingsService["get"]>>): boolean {
    return effectivePlan(user, settings) !== "free";
  }

  private requirementsOf(doc: CvDocument): CvJobRequirements | null {
    const a = doc.jobAnalysis as { requirements?: CvJobRequirements | null } | null;
    return a?.requirements ?? null;
  }

  /**
   * Runs one AI call on a CV if the person may: paid plans always; pack-paid CVs up to PACK_AI_PER_CV
   * per kind (taken atomically, given back if the engine fails).
   */
  private async withAi<T>(user: User, doc: CvDocument, column: "aiPolishUsed" | "aiReviewUsed", label: string, run: () => Promise<T>): Promise<T> {
    const access = aiAccess(this.paidPlan(user, await this.settings.get()), doc.charge);
    if (!access) throw new PaywallException(`${label} comes with Pro, Career and CV packs.`);
    if (access === "plan") return run();
    const taken = await this.prisma.cvDocument.updateMany({ where: { id: doc.id, [column]: { lt: PACK_AI_PER_CV } }, data: { [column]: { increment: 1 } } });
    if (taken.count === 0) throw new PaywallException(`You've used the ${PACK_AI_PER_CV} ${label.toLowerCase()}s that come with this CV. Pro and Career include it on every CV.`);
    try {
      return await run();
    } catch (e) {
      await this.prisma.cvDocument.update({ where: { id: doc.id }, data: { [column]: { decrement: 1 } } }).catch(() => undefined);
      throw e;
    }
  }

  /** AI polish (paid plans, pack-paid CVs). Returns the rewritten CV for the editor to apply; nothing is saved here. */
  async polish(user: User, id: string, body: { content?: CvContent; targets: CvPolishTarget[] | "all" }): Promise<CvPolishResponse> {
    const doc = await this.owned(user, id);
    const result = await this.withAi(user, doc, "aiPolishUsed", "AI polish", () =>
      this.engine.polish(body.content ?? (doc.content as CvContent), doc.templateId, body.targets, this.requirementsOf(doc)),
    );
    return { ...result, content: toPlainContent(result.content) };
  }

  /**
   * Ask AI (paid plans, pack-paid CVs; counts as a polish): does whatever they ask ("change my email to…",
   * "add my LinkedIn", "make my experience stronger") to the CV as it is in the editor. Returns the new CV for
   * the editor to apply (with Undo); nothing is saved here.
   */
  async aiEdit(user: User, id: string, body: { content?: CvContent; request: string }): Promise<{ content: CvContent }> {
    const doc = await this.owned(user, id);
    const content = body.content ?? (doc.content as CvContent);
    const sourceText = cvAsText(content);
    if (sourceText.length < 20) throw new BadRequestException("Add a little to your CV first");
    const result = await this.withAi(user, doc, "aiPolishUsed", "Ask AI", () =>
      this.engine.generate({ flowType: "improve", mode: "edit", sourceText, requests: body.request.trim(), templateId: doc.templateId, ...ENGINE_BOOST, enhancementLevel: 0.7 }),
    );
    if (result.mismatch) throw new BadRequestException("That didn't work. Try asking another way.");
    return { content: toPlainContent(result.candidateData as Record<string, unknown>) };
  }

  /**
   * "Do you have any of these?" after tailoring: the job's gaps they say they have (with optional
   * where / how) go into the CV. Part of the tailoring, so never metered and open to locked CVs too;
   * only gaps still on this CV's list are accepted, and they leave the list, so it can't be reused
   * as free Ask AI.
   */
  async addGaps(user: User, id: string, body: { content?: CvContent; items: { gap: string; detail?: string }[] }): Promise<CvDetailDto> {
    const doc = await this.owned(user, id);
    const analysis = (doc.jobAnalysis ?? {}) as Record<string, unknown> & { gaps?: string[] };
    const open = new Map((analysis.gaps ?? []).map((g) => [g.trim().toLowerCase(), g]));
    const items = body.items.filter((i) => open.has(i.gap.trim().toLowerCase()));
    if (!items.length) throw new BadRequestException("Those are already on your CV");
    const content = body.content ?? (doc.content as CvContent);
    const requests = [
      "The person confirmed they have these things the job asks for, which the CV doesn't show yet.",
      "Add every one of them where it fits best (skills, a job's bullets, education, certifications or the summary), worded professionally, using what they wrote about it. Use only what they wrote: no invented employers, dates, numbers or certificates.",
      ...items.map((i) => `- ${open.get(i.gap.trim().toLowerCase())}: ${i.detail?.trim() || "they have this (no more detail given)"}`),
    ].join("\n");
    const result = await this.engine.generate({ flowType: "improve", mode: "edit", sourceText: cvAsText(content), requests, templateId: doc.templateId, ...ENGINE_BOOST, enhancementLevel: 0.6 });
    if (result.mismatch) throw new BadRequestException("That didn't work. Please try again.");
    const added = new Set(items.map((i) => i.gap.trim().toLowerCase()));
    const updated = await this.prisma.cvDocument.update({
      where: { id: doc.id },
      data: {
        content: toPlainContent(result.candidateData as Record<string, unknown>) as Prisma.InputJsonValue,
        jobAnalysis: { ...analysis, gaps: (analysis.gaps ?? []).filter((g) => !added.has(g.trim().toLowerCase())) } as Prisma.InputJsonValue,
      },
    });
    const settings = await this.settings.get();
    return this.detail(updated, user, await this.jobTitles([updated.jobId]), this.paidPlan(user, settings));
  }

  /** AI check (paid plans, pack-paid CVs): recruiter-style tips. */
  async review(user: User, id: string, content?: CvContent): Promise<CvReviewTip[]> {
    const doc = await this.owned(user, id);
    return this.withAi(user, doc, "aiReviewUsed", "AI check", () => this.engine.review(content ?? (doc.content as CvContent), doc.templateId, this.requirementsOf(doc)));
  }

  async templates(): Promise<CvTemplateDto[]> {
    return this.engine.listTemplates();
  }

  async previewHtml(user: User, id: string): Promise<string> {
    const doc = await this.owned(user, id);
    return this.engine.previewHtml(doc.content as CvContent, doc.templateId);
  }

  /* ---------- making CVs ---------- */

  /** An uploaded CV → its text (for "Improve my CV"). Nothing is stored. */
  async importFile(file: { buffer: Buffer; originalname: string; mimetype: string; size: number }): Promise<{ text: string }> {
    if (!/\.(pdf|docx|png|jpe?g)$/i.test(file.originalname)) throw new BadRequestException("Upload a PDF, Word (.docx) file or a photo");
    const text = await this.engine.importFile(file);
    if (text.trim().length < 40) throw new BadRequestException("We couldn't read much from that file. Try a clearer photo or a PDF.");
    return { text: text.slice(0, 25_000) };
  }

  async generate(user: User, req: CvGenerateRequest): Promise<CvGenerateResponse> {
    const settings = await this.settings.get();
    const limits = resolveLimits(effectivePlan(user, settings), settings);
    const { used, tasterUsed, unpaidCount } = await this.usage(user.id);

    // What the engine works from.
    let sourceText = req.sourceText?.trim() ?? "";
    let jobDescription: string | undefined;
    let job: { id: string; title: string; company: string | null } | null = null;
    let baseCv: CvDocument | null = null;
    if (req.flow === "tailor") {
      // A job in the app, or a job post they pasted (CV tab → Tailor to a job).
      const pasted = req.jobId ? "" : (req.jobText?.trim() ?? "");
      if (!req.jobId && pasted.length < 3) throw new BadRequestException("Pick the job to tailor your CV to");
      if (req.jobId) {
        const found = await this.prisma.job.findUnique({
          where: { id: req.jobId },
          include: { sightings: { where: { isFirst: true }, take: 1, include: { rawPost: { select: { text: true, pageText: true } } } } },
        });
        if (!found) throw new NotFoundException("Job not found");
        job = found;
        const raw = found.sightings[0]?.rawPost;
        jobDescription = jobDescriptionFor(found, [raw?.text, raw?.pageText].filter(Boolean).join("\n\n") || null);
      } else jobDescription = pasted.slice(0, 18_000);
      baseCv = req.baseCvId
        ? await this.owned(user, req.baseCvId)
        : await this.prisma.cvDocument.findFirst({ where: { userId: user.id, kind: "base", deletedAt: null }, orderBy: { updatedAt: "desc" } });
      if (!baseCv) throw new BadRequestException("Create your CV first, then tailor it");
      sourceText = cvAsText(baseCv.content as CvContent);
    } else {
      // "Improve my CV" from one they already have here: work from that CV (and keep its design).
      if (req.flow === "improve" && req.baseCvId && !sourceText) {
        baseCv = await this.owned(user, req.baseCvId);
        sourceText = cvAsText(baseCv.content as CvContent);
      }
      if (sourceText.length < 40) throw new BadRequestException("Tell us a bit more about your experience (a few sentences at least)");
      if (req.phone) sourceText = `${sourceText}\nPhone: ${req.phone}`;
      if (req.location) sourceText = `${sourceText}\nLocation: ${req.location}`;
      // A job post they pasted: the same call writes the CV and tailors it, charged as one new CV.
      const pasted = req.jobText?.trim();
      if (pasted) {
        if (pasted.length < 3) throw new BadRequestException("Paste the job post, or at least the job title");
        jobDescription = pasted.slice(0, 18_000);
      }
    }
    const tailored = req.flow === "tailor" || Boolean(jobDescription);

    // Everyone's first new CV (create / improve) is free; deleted CVs count, so it's one per person.
    const freeBase = req.flow !== "tailor" && (await this.prisma.cvDocument.count({ where: { userId: user.id, charge: "free_base" } })) === 0;
    const decision = decideCharge({
      flow: req.flow,
      freeBase,
      tasterUsed,
      limits,
      usedThisMonth: used,
      credits: { new: user.cvNewCredits, tailor: user.cvTailorCredits },
      unpaidCount,
      unpaidCap: settings.unpaidCvCap,
    });
    if ("blocked" in decision) {
      throw new PaywallException(`You've used your free CVs (${unpaidCount} are waiting to be unlocked).`);
    }

    // What they asked for goes to the engine as their own requests, which may change their details too
    // ("use my work email"): then name and email go in as source, not as fixed identity the engine copies.
    const requests = req.focus?.trim() || undefined;
    const identity = requests ? {} : { name: req.name, email: req.email };
    if (requests) sourceText = [req.name ? `Name: ${req.name}` : "", req.email ? `Email: ${req.email}` : "", sourceText].filter(Boolean).join("\n");

    // Tailoring: read what the job asks for at the same time (the score's job match). Optional.
    const [result, requirements] = await Promise.all([
      this.engine.generate({
        flowType: req.flow,
        sourceText,
        jobDescription,
        templateId: req.templateId ?? baseCv?.templateId ?? DEFAULT_CV_TEMPLATE,
        ...identity,
        requests,
        // CVs here often start thin and weak: the engine rewrites and tailors much harder (ENGINE_BOOST).
        ...ENGINE_BOOST,
      }),
      // (A bare job title is too short to analyse: no job match then.)
      jobDescription && jobDescription.length >= 40 ? this.engine.jobRequirements(jobDescription).catch(() => null) : Promise.resolve(null),
    ]);
    if (result.mismatch) return { status: "mismatch", reason: result.reason, missing: result.missing };
    const content = toPlainContent(result.candidateData as Record<string, unknown>);

    const kind = tailored ? "tailored" : "base";
    // A pasted job has no Job row: its title comes from the post (or a short pasted title itself).
    const titleJob = job ?? (tailored && jobDescription ? pastedJobTitle(jobDescription, requirements?.title) : undefined);
    // A pack credit is spent only once the CV exists (a failed or mismatched run costs nothing).
    let charge: string = decision.charge;
    let lockedProduct: string | null = decision.charge === "locked" ? decision.product : null;
    if (decision.charge === "credit") {
      const column = req.flow === "tailor" ? "cvTailorCredits" : "cvNewCredits";
      const spent = await this.prisma.user.updateMany({ where: { id: user.id, [column]: { gt: 0 } }, data: { [column]: { decrement: 1 } } });
      if (spent.count === 0) {
        charge = "locked";
        lockedProduct = req.flow === "tailor" ? "cv_tailor" : "cv_new";
      }
    }
    const doc = await this.prisma.cvDocument.create({
      data: {
        userId: user.id,
        title: cvTitle(kind, content, titleJob),
        kind,
        flow: req.flow,
        jobId: job?.id ?? req.forJobId ?? null,
        baseCvId: baseCv?.id ?? null,
        templateId: result.templateId,
        content: content as Prisma.InputJsonValue,
        charge,
        lockedProduct,
        jobAnalysis: (result.jobAnalysis || requirements ? { ...(result.jobAnalysis ?? {}), requirements } : undefined) as Prisma.InputJsonValue | undefined,
        questions: (result.questions ?? []) as Prisma.InputJsonValue,
      },
    });
    const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    return { status: "ok", cv: this.detail(doc, fresh, job ? new Map([[job.id, job.title]]) : new Map(), this.paidPlan(user, settings)) };
  }

  /* ---------- editing ---------- */

  async update(user: User, id: string, patch: { title?: string; templateId?: string; content?: CvContent }): Promise<CvDetailDto> {
    const doc = await this.owned(user, id);
    if (patch.templateId) {
      const known = await this.engine.listTemplates().catch(() => []);
      if (known.length && !known.some((t) => t.id === patch.templateId)) throw new BadRequestException("Unknown template");
    }
    const updated = await this.prisma.cvDocument.update({
      where: { id: doc.id },
      data: {
        ...(patch.title ? { title: patch.title.slice(0, 120) } : {}),
        ...(patch.templateId ? { templateId: patch.templateId } : {}),
        ...(patch.content ? { content: patch.content as Prisma.InputJsonValue } : {}),
      },
    });
    const settings = await this.settings.get();
    return this.detail(updated, user, await this.jobTitles([updated.jobId]), this.paidPlan(user, settings));
  }

  async remove(user: User, id: string): Promise<void> {
    const doc = await this.owned(user, id);
    // Kept as a hidden row so it still counts toward free and plan usage.
    await this.prisma.cvDocument.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
  }

  /* ---------- delivery ---------- */

  /** Sends the PDF to the person's Telegram chat (watermarked while unpaid). */
  /** The Mini App's Download: the clean PDF to the chat. Locked CVs are downloaded by unlocking them, never as a watermarked preview. */
  async download(user: User, id: string): Promise<{ sent: boolean; watermarked: boolean }> {
    const doc = await this.owned(user, id);
    if (doc.charge === "locked") throw new PaywallException("Get a CV pack to download this CV.");
    return this.sendPdf(user, doc.id);
  }

  async sendPdf(user: Pick<User, "id" | "telegramId">, id: string): Promise<{ sent: boolean; watermarked: boolean }> {
    const doc = await this.prisma.cvDocument.findUnique({ where: { id } });
    if (!doc || doc.deletedAt || doc.userId !== user.id) throw new NotFoundException("CV not found");
    const watermarked = doc.charge === "locked";
    const pdf = await this.engine.pdf(doc.content as CvContent, doc.templateId, watermarked);
    const name = ((doc.content as CvContent).personal?.full_name ?? "CV").replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "CV";
    const caption = watermarked
      ? `<b>${escapeHtml(doc.title)}</b>\nPreview copy (watermarked). Unlock it in the app with a CV pack to get the clean PDF.`
      : `<b>${escapeHtml(doc.title)}</b>\nYour CV, ready to send to employers.`;
    const sent = await this.bot.sendDocument(user, pdf, `${name} - CV${watermarked ? " (preview)" : ""}.pdf`, caption);
    return { sent, watermarked };
  }

  /* ---------- helpers ---------- */

  private async owned(user: User, id: string): Promise<CvDocument> {
    const doc = await this.prisma.cvDocument.findUnique({ where: { id } });
    if (!doc || doc.deletedAt) throw new NotFoundException("CV not found");
    if (doc.userId !== user.id) throw new ForbiddenException();
    return doc;
  }

  private async jobTitles(ids: (string | null)[]): Promise<Map<string, string>> {
    const clean = [...new Set(ids.filter((x): x is string => !!x))];
    if (!clean.length) return new Map();
    const jobs = await this.prisma.job.findMany({ where: { id: { in: clean } }, select: { id: true, title: true, company: true } });
    return new Map(jobs.map((j) => [j.id, `${j.title}${j.company ? ` · ${j.company}` : ""}`]));
  }

  private summary(d: CvDocument, jobs: Map<string, string>): CvSummaryDto {
    const locked = d.charge === "locked";
    return {
      id: d.id,
      title: d.title,
      kind: d.kind as CvSummaryDto["kind"],
      flow: d.flow as CvSummaryDto["flow"],
      templateId: d.templateId,
      locked,
      jobId: d.jobId,
      jobTitle: d.jobId ? (jobs.get(d.jobId) ?? null) : null,
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  private detail(d: CvDocument, user: Pick<User, "cvNewCredits" | "cvTailorCredits">, jobs: Map<string, string>, paidPlan: boolean): CvDetailDto {
    const access = aiAccess(paidPlan, d.charge);
    const analysis = (d.jobAnalysis ?? null) as { gaps?: string[] } | null;
    const questions = Array.isArray(d.questions) ? (d.questions as { id: string; question: string; reason?: string }[]) : [];
    return {
      ...this.summary(d, jobs),
      unlockCredits: d.charge !== "locked" ? 0 : d.lockedProduct === "cv_tailor" ? user.cvTailorCredits : user.cvNewCredits,
      content: d.content as CvContent,
      baseCvId: d.baseCvId,
      gaps: analysis?.gaps ?? [],
      questions: questions.filter((q) => q && typeof q.question === "string").slice(0, 5),
      jobRequirements: this.requirementsOf(d),
      canPolish: access !== null,
      aiLeft: access === "pack" ? { polish: Math.max(0, PACK_AI_PER_CV - d.aiPolishUsed), review: Math.max(0, PACK_AI_PER_CV - d.aiReviewUsed) } : null,
    };
  }
}
