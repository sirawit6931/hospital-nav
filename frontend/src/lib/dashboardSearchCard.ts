import type {
  AnalyticsSummaryResponse,
  AnalyticsTopSelectedSearch,
  AnalyticsZeroResultSearchItem,
} from "@/lib/analytics";

export type SearchCardTab = "popular" | "zero_result";

export interface SearchCardTabMeta {
  popularItems: AnalyticsTopSelectedSearch[];
  zeroResultItems: AnalyticsZeroResultSearchItem[];
  popularCount: number;
  zeroResultCount: number;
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
 * Extracts normalized tab lists and counts for the 'คำค้นหาจากผู้ใช้' dashboard card.
 */
export function getSearchCardTabMeta(
  summary?: Pick<
    AnalyticsSummaryResponse,
    "top_selected_searches" | "zero_result_searches"
  > | null
): SearchCardTabMeta {
  const popularItems = Array.isArray(summary?.top_selected_searches)
    ? summary.top_selected_searches
    : [];
  const zeroResultItems = Array.isArray(summary?.zero_result_searches)
    ? summary.zero_result_searches
    : [];

  return {
    popularItems,
    zeroResultItems,
    popularCount: popularItems.length,
    zeroResultCount: zeroResultItems.length,
  };
}
