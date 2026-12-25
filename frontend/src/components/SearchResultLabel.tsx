import { Building2, Stethoscope } from "lucide-react";
import { searchRanges, type SearchSuggestion } from "@/lib/search";

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const ranges = searchRanges(text, query);
  const parts = ranges.map(([start, end], i) => {
    const prefix = text.slice(ranges[i - 1]?.[1] ?? 0, start);
    return (
      <span key={start}>
        {prefix}<mark className="rounded bg-teal-100 text-[#0F766E]">{text.slice(start, end)}</mark>
      </span>
    );
  });
  return <>{parts}{text.slice(ranges.at(-1)?.[1] ?? 0)}</>;
}

export default function SearchResultLabel({ item, query, lang }: {
  item: SearchSuggestion;
  query: string;
  lang: "th" | "en";
}) {
  const department = item.matchType === "department";
  const Icon = department ? Stethoscope : Building2;
  const label = department ? (lang === "th" ? "แผนก" : "Department") : (lang === "th" ? "อาคาร" : "Building");
  const tint = department ? "bg-blue-50 text-blue-700" : "bg-teal-50 text-teal-800";
  return (
    <>
      <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${tint}`}>
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[14px] font-bold text-[#1A2421] break-words">
            <HighlightMatch text={item.primaryText} query={query} />
          </span>
          <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${tint}`}>{label}</span>
          {item.building.is_active === false && (
            <span className="rounded-full bg-amber-100 px-1.5 text-xs font-bold text-amber-900">
              {lang === "th" ? "ปิดใช้งานชั่วคราว" : "Closed"}
            </span>
          )}
        </span>
        {item.secondaryText && (
          <span className={`block text-[12.5px] text-[#4A5C56] ${item.snippet || department ? "break-words" : "truncate"}`}>
            <HighlightMatch text={item.secondaryText} query={query} />
          </span>
        )}
      </span>
    </>
  );
}
