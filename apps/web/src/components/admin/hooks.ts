"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminFeedbackCreate, AdminFeedbackPatch, AnalyticsRange, CreatorCreate, CreatorPatch, CreatorPayoutRequest, AdminGrantPlan, AdminPaymentRange, AdminPaymentStatusFilter, AdminSettingsDto, AdminSlidePhoto, AdminUserPlanFilter, AdminUserStatusFilter, BroadcastAudience, BroadcastRequest, DailyPicksSendRequest, SlidePhotoPatch } from "@ethio/shared";
import { api } from "@/lib/api";
import { useSession } from "../miniapp/session";

/** Admin data (Mini App → Admin). The API refuses non-admins. */

export function useAdminOverview() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "overview"], queryFn: () => api.admin.overview(token), staleTime: 15_000 });
}

export function useAdminAnalytics(days: AnalyticsRange) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "analytics", days], queryFn: () => api.admin.analytics(token, days), staleTime: 30_000, placeholderData: (prev) => prev });
}

export function useReviewQueue() {
  const { token } = useSession();
  return useInfiniteQuery({
    queryKey: ["admin", "review"],
    queryFn: ({ pageParam }) => api.admin.review(token, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useReviewAction() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { id: string; action: "approve" | "reject"; professionId?: string; functionId?: string }) =>
      a.action === "approve"
        ? api.admin.approve(token, a.id, { professionId: a.professionId, functionId: a.functionId })
        : api.admin.reject(token, a.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export function useAdminSettings() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "settings"], queryFn: () => api.admin.settings(token) });
}

/** Uploads a daily slide set's background photo (already a 1080×1920 JPEG), then reloads the settings. */
export function useUploadSlideBackground() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ group, jpeg }: { group: "pay" | "intl"; jpeg: Blob }) => api.admin.slideBackground(token, group, jpeg),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "settings"] }),
  });
}

export function useSaveSettings() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<AdminSettingsDto>) => api.admin.saveSettings(token, body),
    onSuccess: (data) => {
      qc.setQueryData(["admin", "settings"], data);
      void qc.invalidateQueries({ queryKey: ["pricing"] });
      void qc.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
  });
}

export function useAdminSources() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "sources"], queryFn: () => api.admin.sources(token) });
}

export function useSourceActions() {
  const { token } = useSession();
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ["admin", "sources"] });
  return {
    patch: useMutation({
      mutationFn: (a: { id: string; body: Parameters<typeof api.admin.patchSource>[2] }) => api.admin.patchSource(token, a.id, a.body),
      onSuccess: done,
    }),
    add: useMutation({ mutationFn: (handle: string) => api.admin.addSource(token, handle), onSuccess: done }),
  };
}

export interface UsersFilter {
  q: string;
  plan: AdminUserPlanFilter;
  status: AdminUserStatusFilter;
  joined: "" | "7d" | "30d";
}

export function useAdminUsers(f: UsersFilter) {
  const { token } = useSession();
  return useInfiniteQuery({
    queryKey: ["admin", "users", f],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ plan: f.plan, status: f.status });
      if (f.q.trim()) p.set("q", f.q.trim());
      if (f.joined) p.set("joined", f.joined);
      if (pageParam) p.set("cursor", pageParam);
      return api.admin.users(token, p.toString());
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (prev) => prev,
  });
}

export function useAdminPayments(f: { status: AdminPaymentStatusFilter; range: AdminPaymentRange }) {
  const { token } = useSession();
  return useInfiniteQuery({
    queryKey: ["admin", "payments", f],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams(f);
      if (pageParam) p.set("cursor", pageParam);
      return api.admin.payments(token, p.toString());
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (prev) => prev,
  });
}

export function useAdminUser(id: string | null) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "user", id], queryFn: () => api.admin.user(token, id!), enabled: !!id });
}

export function useGrantPlan(id: string) {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AdminGrantPlan) => api.admin.grant(token, id, body),
    onSuccess: (data) => {
      qc.setQueryData(["admin", "user", id], data);
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
  });
}

/** How many people a broadcast would reach. */
export function useBroadcastAudience(audience: BroadcastAudience) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "broadcast", audience], queryFn: () => api.admin.broadcastAudience(token, audience), staleTime: 30_000 });
}

export function useBroadcast() {
  const { token } = useSession();
  return useMutation({ mutationFn: (body: BroadcastRequest) => api.admin.broadcast(token, body) });
}

export function useAdminCreators() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "creators"], queryFn: () => api.admin.creators(token), staleTime: 15_000 });
}

export function useAdminCreator(id: string | null) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "creator", id], queryFn: () => api.admin.creator(token, id!), enabled: !!id });
}

/** Create / edit / record a payout: each returns the creator's detail, which replaces the cached copy. */
export function useCreatorActions() {
  const { token } = useSession();
  const qc = useQueryClient();
  const done = (data: { id: string }) => {
    qc.setQueryData(["admin", "creator", data.id], data);
    void qc.invalidateQueries({ queryKey: ["admin", "creators"] });
  };
  return {
    create: useMutation({ mutationFn: (body: CreatorCreate) => api.admin.createCreator(token, body), onSuccess: done }),
    update: useMutation({ mutationFn: (a: { id: string; body: CreatorPatch }) => api.admin.updateCreator(token, a.id, a.body), onSuccess: done }),
    payout: useMutation({ mutationFn: (a: { id: string; body: CreatorPayoutRequest }) => api.admin.addCreatorPayout(token, a.id, a.body), onSuccess: done }),
  };
}

/** Failed-payment message for people already lost: who would get it now, and an example. */
export function useWinbackPreview() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "winback"], queryFn: () => api.admin.winbackPreview(token), staleTime: 15_000 });
}

export function useSendWinback() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.admin.winbackSend(token),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin", "winback"] }),
  });
}

/** The example failed-payment message, to the admin's own chat. */
export function useTestWinback() {
  const { token } = useSession();
  return useMutation({ mutationFn: () => api.admin.winbackTest(token) });
}

/* ---------- Feedback ---------- */

export function useFeedbackRounds() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "feedback"], queryFn: () => api.admin.feedbackRounds(token), staleTime: 15_000 });
}

export function useFeedbackRound(id: string | null) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "feedback", id], queryFn: () => api.admin.feedbackRound(token, id!), enabled: !!id, staleTime: 15_000 });
}

export function useFeedbackAudience(kind: AdminFeedbackCreate["kind"], audience: AdminFeedbackCreate["audience"]) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "feedback-audience", kind, audience], queryFn: () => api.admin.feedbackAudience(token, kind, audience), staleTime: 30_000 });
}

export function useStartFeedback() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AdminFeedbackCreate) => api.admin.feedbackCreate(token, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin", "feedback"] }),
  });
}

export function useUpdateFeedback() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: AdminFeedbackPatch & { id: string }) => api.admin.feedbackUpdate(token, id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "feedback"] }),
  });
}

export function useStopFeedback() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.feedbackStop(token, id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin", "feedback"] }),
  });
}

/** Daily TikTok slides: make one post for me now (the worker sends it within a minute). */
export function useSendDailyPicks() {
  const { token } = useSession();
  return useMutation({ mutationFn: (body: DailyPicksSendRequest) => api.admin.dailyPicksSend(token, body) });
}

/** The photo bank for the opening and closing slides; every change returns the whole bank. */
export function useSlidePhotos() {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "slide-photos"], queryFn: () => api.admin.slidePhotos(token) });
}
export function useSlidePhotoActions() {
  const { token } = useSession();
  const qc = useQueryClient();
  const onSuccess = (data: AdminSlidePhoto[]) => qc.setQueryData(["admin", "slide-photos"], data);
  return {
    add: useMutation({ mutationFn: (jpeg: Blob) => api.admin.addSlidePhoto(token, jpeg), onSuccess }),
    patch: useMutation({ mutationFn: (a: { id: string; body: SlidePhotoPatch }) => api.admin.patchSlidePhoto(token, a.id, a.body), onSuccess }),
    remove: useMutation({ mutationFn: (id: string) => api.admin.deleteSlidePhoto(token, id), onSuccess }),
  };
}

/* ---------- Payments check ---------- */

/** Chapa's payments next to ours (asks Chapa each time, so it isn't refetched on its own). */
export function usePaymentsCheck(days: number) {
  const { token } = useSession();
  return useQuery({ queryKey: ["admin", "payments-check", days], queryFn: () => api.admin.paymentsCheck(token, days), staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
}

export function useSettlePayment() {
  const { token } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.paymentSettle(token, id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }),
  });
}
