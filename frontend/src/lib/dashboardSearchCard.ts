import type {
  AnalyticsSummaryResponse,
  AnalyticsTopSelectedSearch,
} from "@/lib/analytics";

export interface PopularSearchCardMeta {
  popularItems: AnalyticsTopSelectedSearch[];
  popularCount: number;
}

const TARGET_TYPE_LABELS: Record<string, string> = {
  building: "อาคาร",
  department: "แผนก",
  service: "จุดบริการ",
};

/**
 * Formats search target_type into a concise Thai badge label for the Admin Dashboard.
 */
export function formatSearchTargetTypeLabel(targetType: string): string {
  const key = typeof targetType === "string" ? targetType.trim().toLowerCase() : "";
  return TARGET_TYPE_LABELS[key] ?? "อาคาร";
}

/**
 * Extracts normalized popular selected search items and count for the 'คำค้นหายอดนิยม' dashboard card.
 */
export function getPopularSearchCardMeta(
  summary?: Pick<AnalyticsSummaryResponse, "top_selected_searches"> | null
): PopularSearchCardMeta {
  const popularItems = Array.isArray(summary?.top_selected_searches)
    ? summary.top_selected_searches
    : [];

  return {
    popularItems,
    popularCount: popularItems.length,
  };
}
