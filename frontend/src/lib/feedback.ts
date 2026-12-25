import { api } from "@/lib/api";
import type { AnalyticsRangeKey } from "@/lib/analytics";
import type {
  FeedbackCategory,
  FeedbackLang,
  FeedbackStatus,
  FeedbackSummaryCounters,
} from "@/utils/feedbackHelpers";

export interface UserFeedbackItem {
  id: number;
  category: FeedbackCategory;
  building_id: number | null;
  building_name: string;
  rating: number | null;
  message: string;
  status: FeedbackStatus;
  admin_note: string;
  lang: FeedbackLang;
  created_at: string;
  updated_at: string;
}

export type UserFeedbackSummary = FeedbackSummaryCounters;

export interface AdminFeedbackListResponse {
  range: AnalyticsRangeKey;
  items: UserFeedbackItem[];
  total_filtered: number;
  limit: number;
  offset: number;
  summary: UserFeedbackSummary;
}

export interface CreateFeedbackPayload {
  category: FeedbackCategory;
  building_id?: number | null;
  building_name?: string;
  rating?: number | null;
  message: string;
  lang: FeedbackLang;
  website?: string;
}

export interface UpdateFeedbackPayload {
  status?: FeedbackStatus;
  admin_note?: string;
}

export interface FetchAdminFeedbackParams {
  range: AnalyticsRangeKey;
  status?: FeedbackStatus | "all";
  category?: FeedbackCategory | "all";
  limit?: number;
  offset?: number;
}

export async function submitPublicFeedback(
  payload: CreateFeedbackPayload
): Promise<UserFeedbackItem> {
  const res = await api.post<UserFeedbackItem>("/api/feedback", payload);
  return res.data;
}

export async function fetchAdminFeedback(
  params: FetchAdminFeedbackParams
): Promise<AdminFeedbackListResponse> {
  const query: Record<string, string | number> = {
    range: params.range,
  };
  if (params.status && params.status !== "all") {
    query.status = params.status;
  }
  if (params.category && params.category !== "all") {
    query.category = params.category;
  }
  if (typeof params.limit === "number") {
    query.limit = params.limit;
  }
  if (typeof params.offset === "number") {
    query.offset = params.offset;
  }

  const res = await api.get<AdminFeedbackListResponse>("/api/admin/feedback", {
    params: query,
  });
  return res.data;
}

export async function updateAdminFeedback(
  id: number,
  payload: UpdateFeedbackPayload
): Promise<UserFeedbackItem> {
  const res = await api.patch<UserFeedbackItem>(
    `/api/admin/feedback/${id}`,
    payload
  );
  return res.data;
}

export async function deleteAdminFeedback(
  id: number
): Promise<{ deleted: boolean; id: number }> {
  const res = await api.delete<{ deleted: boolean; id: number }>(
    `/api/admin/feedback/${id}`
  );
  return res.data;
}
