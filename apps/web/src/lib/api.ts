import type {
  AdminAnalyticsDto,
  AnalyticsRange,
  UserEventKind,
  CvContact,
  MessagingStatusDto,
  PackCheckoutRequest,
  AdminOverviewDto,
  AdminSettingsDto,
  AdminSlidePhoto,
  AdminSourceDto,
  DailyPicksSendRequest,
  SlidePhotoPatch,
  AdminGrantPlan,
  AdminUserDetail,
  AdminUsersPage,
  AdminPaymentsPage,
  AuthResponse,
  ReviewPage,
  CheckoutRequest,
  CheckoutResponse,
  PayMethodDto,
  CvContent,
  CvDetailDto,
  CvGenerateRequest,
  CvGenerateResponse,
  CvListDto,
  CvReviewTip,
  CvTemplateDto,
  JobCardDto,
  JobFeedPage,
  JobFeedQuery,
  MeDto,
  PaymentCheckDto,
  PaymentDto,
  SettleOutcome,
  PreferencesDto,
  PreferencesInput,
  PricingDto,
  ResolveTermRequest,
  ResolveTermResponse,
  TaxonomyDto,
  BroadcastAudience,
  BroadcastRequest,
  BroadcastResult,
  WinbackCatchUpDto,
  SourceType,
  AdminFeedbackCreate,
  AdminFeedbackDetail,
  AdminFeedbackPatch,
  AdminFeedbackRound,
  FeedbackAnswer,
  FeedbackPromptDto,
  ShareAppKind,
  AdminCreatorDetail,
  AdminCreatorRow,
  CreatorCreate,
  CreatorPatch,
  CreatorPayoutRequest,
  MyCreatorDto,
} from "@ethio/shared";
import { API_URL } from "./config";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

/**
 * `timeoutMs` gives up on a request that hangs (slow network), so the screen can offer "Try again"
 * instead of a skeleton that never ends. Off by default: AI calls (CV generate, polish) run long.
 */
async function request<T>(path: string, init: RequestInit & { token?: string; timeoutMs?: number } = {}): Promise<T> {
  const { token, headers, timeoutMs, ...rest } = init;
  // AbortController + setTimeout rather than AbortSignal.timeout: older Telegram webviews lack it.
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...rest,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    });
  } catch {
    throw new ApiError(
      0,
      controller?.signal.aborted
        ? "The connection is too slow right now. Check your internet and try again."
        : "Can't reach the server. Check your connection and try again.",
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[]; issues?: ApiError["issues"] };
    const message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
    throw new ApiError(res.status, message || `Request failed (${res.status})`, body.issues ?? []);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  loginTelegram: (initData: string) =>
    request<AuthResponse>("/auth/telegram", { method: "POST", body: JSON.stringify({ initData }), timeoutMs: 20_000 }),
  loginDev: (telegramId?: number) =>
    request<AuthResponse>("/auth/dev", { method: "POST", body: JSON.stringify(telegramId ? { telegramId } : {}) }),
  taxonomy: () => request<TaxonomyDto>("/taxonomy"),
  resolveTerm: (token: string, body: ResolveTermRequest) =>
    request<ResolveTermResponse>("/taxonomy/resolve", { method: "POST", token, body: JSON.stringify(body) }),
  me: (token: string) => request<MeDto>("/me", { token }),
  /** Activity for Admin → Analytics. keepalive: it still goes out when the page closes (e.g. opening the source). */
  track: (token: string, kind: Exclude<UserEventKind, "app_open">, jobId?: string, ref?: string) =>
    request<void>("/me/events", { method: "POST", token, keepalive: true, body: JSON.stringify({ kind, jobId, ref }) }),
  /** The feedback pop-up: a star rating or a question with choices (Admin → Feedback). */
  feedbackPrompt: (token: string) => request<{ prompt: FeedbackPromptDto | null }>("/me/feedback", { token }),
  feedbackShown: (token: string, id: string) => request<void>(`/me/feedback/${id}/shown`, { method: "POST", token }),
  feedbackSkip: (token: string, id: string) => request<void>(`/me/feedback/${id}/skip`, { method: "POST", token }),
  feedbackAnswer: (token: string, id: string, body: FeedbackAnswer) => request<void>(`/me/feedback/${id}`, { method: "POST", token, body: JSON.stringify(body) }),
  prepareAppShare: (token: string, kind: ShareAppKind) => request<{ id: string }>("/share/app", { method: "POST", token, body: JSON.stringify({ kind }) }),
  prepareJobShare: (token: string, jobId: string) => request<{ id: string }>(`/jobs/${jobId}/share`, { method: "POST", token }),
  setCvContact: (token: string, body: CvContact) => request<MeDto>("/me/cv-contact", { method: "PUT", token, body: JSON.stringify(body) }),
  updateMe: (token: string, body: { alertsPaused: boolean }) =>
    request<MeDto>("/me", { method: "PATCH", token, body: JSON.stringify(body) }),
  myCreator: (token: string) => request<MyCreatorDto>("/me/creator", { token }),
  messaging: (token: string) => request<MessagingStatusDto>("/me/messaging", { token }),
  messagingAllowed: (token: string) => request<MessagingStatusDto>("/me/messaging/allowed", { method: "POST", token, body: "{}" }),
  preferences: (token: string) => request<PreferencesDto | null>("/me/preferences", { token }),
  savePreferences: (token: string, body: PreferencesInput) =>
    request<PreferencesDto>("/me/preferences", { method: "PUT", token, body: JSON.stringify(body) }),
  pricing: () => request<PricingDto>("/billing/plans"),
  checkoutPack: (token: string, body: PackCheckoutRequest) =>
    request<CheckoutResponse>("/billing/packs/checkout", { method: "POST", token, body: JSON.stringify(body) }),
  checkout: (token: string, body: CheckoutRequest) =>
    request<CheckoutResponse>("/billing/checkout", { method: "POST", token, body: JSON.stringify(body) }),
  jobs: (token: string, q: JobFeedQuery) => request<JobFeedPage>(`/jobs?${feedParams(q)}`, { token }),
  job: (token: string, id: string) => request<JobCardDto>(`/jobs/${id}`, { token }),
  setSaved: (token: string, id: string, saved: boolean) =>
    request<{ saved: boolean }>(`/jobs/${id}/save`, { method: saved ? "PUT" : "DELETE", token }),
  admin: {
    overview: (token: string) => request<AdminOverviewDto>("/admin/overview", { token }),
    analytics: (token: string, days: AnalyticsRange) => request<AdminAnalyticsDto>(`/admin/analytics?days=${days}`, { token }),
    review: (token: string, cursor?: string) => request<ReviewPage>(`/admin/review${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { token }),
    approve: (token: string, id: string, body: { professionId?: string; functionId?: string }) =>
      request<void>(`/admin/review/${id}/approve`, { method: "POST", token, body: JSON.stringify(body) }),
    reject: (token: string, id: string) => request<void>(`/admin/review/${id}/reject`, { method: "POST", token, body: "{}" }),
    settings: (token: string) => request<AdminSettingsDto>("/admin/settings", { token }),
    saveSettings: (token: string, body: Partial<AdminSettingsDto>) =>
      request<AdminSettingsDto>("/admin/settings", { method: "PUT", token, body: JSON.stringify(body) }),
    sources: (token: string) => request<AdminSourceDto[]>("/admin/sources", { token }),
    patchSource: (token: string, id: string, body: { isActive?: boolean; trust?: number; linkPriority?: number; title?: string; type?: SourceType }) =>
      request<void>(`/admin/sources/${encodeURIComponent(id)}`, { method: "PATCH", token, body: JSON.stringify(body) }),
    users: (token: string, params: string) => request<AdminUsersPage>(`/admin/users?${params}`, { token }),
    user: (token: string, id: string) => request<AdminUserDetail>(`/admin/users/${id}`, { token }),
    grant: (token: string, id: string, body: AdminGrantPlan) =>
      request<AdminUserDetail>(`/admin/users/${id}/plan`, { method: "POST", token, body: JSON.stringify(body) }),
    broadcastAudience: (token: string, audience: BroadcastAudience) => request<BroadcastResult>(`/admin/broadcast/audience?audience=${audience}`, { token }),
    broadcast: (token: string, body: BroadcastRequest) => request<BroadcastResult>("/admin/broadcast", { method: "POST", token, body: JSON.stringify(body) }),
    winbackPreview: (token: string) => request<WinbackCatchUpDto>("/admin/winback", { token }),
    winbackSend: (token: string) => request<WinbackCatchUpDto>("/admin/winback", { method: "POST", token }),
    winbackTest: (token: string) => request<{ sent: boolean }>("/admin/winback/test", { method: "POST", token }),
    dailyPicksSend: (token: string, body: DailyPicksSendRequest) => request<void>("/admin/daily-picks/send", { method: "POST", token, body: JSON.stringify(body) }),
    slidePhotos: (token: string) => request<AdminSlidePhoto[]>("/admin/slide-photos", { token }),
    addSlidePhoto: (token: string, jpeg: Blob) => request<AdminSlidePhoto[]>("/admin/slide-photos", { method: "POST", token, body: jpeg, headers: { "Content-Type": "image/jpeg" } }),
    patchSlidePhoto: (token: string, id: string, body: SlidePhotoPatch) => request<AdminSlidePhoto[]>(`/admin/slide-photos/${id}`, { method: "PATCH", token, body: JSON.stringify(body) }),
    deleteSlidePhoto: (token: string, id: string) => request<AdminSlidePhoto[]>(`/admin/slide-photos/${id}`, { method: "DELETE", token }),
    slideBackground: (token: string, group: "pay" | "intl", jpeg: Blob) =>
      request<{ at: string }>(`/admin/daily-picks/background/${group}`, { method: "POST", token, body: jpeg, headers: { "Content-Type": "image/jpeg" } }),
    payments: (token: string, params: string) => request<AdminPaymentsPage>(`/admin/payments?${params}`, { token }),
    paymentsCheck: (token: string, days: number) => request<PaymentCheckDto>(`/admin/payments/check?days=${days}`, { token }),
    paymentSettle: (token: string, id: string) => request<{ outcome: SettleOutcome }>(`/admin/payments/${id}/settle`, { method: "POST", token }),
    feedbackRounds: (token: string) => request<AdminFeedbackRound[]>("/admin/feedback", { token }),
    feedbackRound: (token: string, id: string) => request<AdminFeedbackDetail>(`/admin/feedback/${id}`, { token }),
    feedbackAudience: (token: string, kind: AdminFeedbackCreate["kind"], audience: AdminFeedbackCreate["audience"]) => request<{ count: number }>(`/admin/feedback/audience?kind=${kind}&audience=${audience}`, { token }),
    feedbackCreate: (token: string, body: AdminFeedbackCreate) => request<AdminFeedbackRound>("/admin/feedback", { method: "POST", token, body: JSON.stringify(body) }),
    feedbackUpdate: (token: string, id: string, body: AdminFeedbackPatch) => request<void>(`/admin/feedback/${id}`, { method: "PATCH", token, body: JSON.stringify(body) }),
    feedbackStop: (token: string, id: string) => request<void>(`/admin/feedback/${id}/stop`, { method: "POST", token }),
    creators: (token: string) => request<AdminCreatorRow[]>("/admin/creators", { token }),
    creator: (token: string, id: string) => request<AdminCreatorDetail>(`/admin/creators/${id}`, { token }),
    createCreator: (token: string, body: CreatorCreate) =>
      request<AdminCreatorDetail>("/admin/creators", { method: "POST", token, body: JSON.stringify(body) }),
    updateCreator: (token: string, id: string, body: CreatorPatch) =>
      request<AdminCreatorDetail>(`/admin/creators/${id}`, { method: "PATCH", token, body: JSON.stringify(body) }),
    addCreatorPayout: (token: string, id: string, body: CreatorPayoutRequest) =>
      request<AdminCreatorDetail>(`/admin/creators/${id}/payouts`, { method: "POST", token, body: JSON.stringify(body) }),
    addSource: (token: string, handle: string) => request<void>("/admin/sources", { method: "POST", token, body: JSON.stringify({ handle }) }),
  },
  cv: {
    list: (token: string) => request<CvListDto>("/cv", { token }),
    get: (token: string, id: string) => request<CvDetailDto>(`/cv/${id}`, { token }),
    preview: (token: string, id: string) => request<{ html: string }>(`/cv/${id}/preview`, { token }),
    templates: (token: string) => request<CvTemplateDto[]>("/cv/templates", { token }),
    generate: (token: string, body: CvGenerateRequest) =>
      request<CvGenerateResponse>("/cv/generate", { method: "POST", token, body: JSON.stringify(body) }),
    update: (token: string, id: string, body: { title?: string; templateId?: string; content?: CvContent }) =>
      request<CvDetailDto>(`/cv/${id}`, { method: "PATCH", token, body: JSON.stringify(body) }),
    remove: (token: string, id: string) => request<void>(`/cv/${id}`, { method: "DELETE", token }),
    send: (token: string, id: string) => request<{ sent: boolean; watermarked: boolean }>(`/cv/${id}/send`, { method: "POST", token, body: "{}" }),
    unlock: (token: string, id: string) => request<CvDetailDto>(`/cv/${id}/unlock`, { method: "POST", token, body: "{}" }),
    aiEdit: (token: string, id: string, body: { content?: CvContent; request: string }) =>
      request<{ content: CvContent }>(`/cv/${id}/ai-edit`, { method: "POST", token, body: JSON.stringify(body) }),
    addGaps: (token: string, id: string, body: { content?: CvContent; items: { gap: string; detail?: string }[] }) =>
      request<CvDetailDto>(`/cv/${id}/add-gaps`, { method: "POST", token, body: JSON.stringify(body) }),
    review: (token: string, id: string, content?: CvContent) =>
      request<{ tips: CvReviewTip[] }>(`/cv/${id}/review`, { method: "POST", token, body: JSON.stringify({ content }) }),
  },
  payment: (token: string, id: string) => request<PaymentDto>(`/billing/payments/${id}`, { token }),
  payMethods: (token: string) => request<PayMethodDto[]>("/billing/methods", { token }),
  paymentOtp: (token: string, id: string, otp: string) =>
    request<PaymentDto>(`/billing/payments/${id}/otp`, { method: "POST", token, body: JSON.stringify({ otp }) }),
};

/** Feed query → URL params (same names the API validates). */
export function feedParams(q: JobFeedQuery): string {
  const p = new URLSearchParams({ scope: q.scope });
  if (q.q?.trim()) p.set("q", q.q.trim());
  if (q.cities?.length) p.set("cities", q.cities.join(","));
  if (q.employmentTypes?.length) p.set("types", q.employmentTypes.join(","));
  if (q.employers?.length) p.set("employers", q.employers.join(","));
  if (q.remote) p.set("remote", "1");
  if (q.postedWithin) p.set("posted", q.postedWithin);
  if (q.closingSoon) p.set("closing", "1");
  if (q.salaryStated) p.set("salary", "1");
  if (q.salaryFrom !== undefined) p.set("pay_from", String(q.salaryFrom));
  if (q.salaryTo !== undefined) p.set("pay_to", String(q.salaryTo));
  if (q.similarTo) p.set("similar", q.similarTo);
  if (q.cursor) p.set("cursor", q.cursor);
  if (q.limit) p.set("limit", String(q.limit));
  return p.toString();
}

/** Multipart upload (no JSON content type: the browser sets the boundary). */
export async function uploadCvFile(token: string, file: File): Promise<{ text: string }> {
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/cv/import`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
    throw new ApiError(res.status, message || `Upload failed (${res.status})`);
  }
  return (await res.json()) as { text: string };
}
