"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Navigation,
  Phone,
} from "lucide-react";
import type { Department } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  findMatchingDepartment,
  getFloorKeyForDepartment,
  getInitialExpandedFloorKeys,
  groupDepartmentsByFloor,
  isSameDepartment,
  parseDepartmentContact,
  type FloorDepartmentGroup,
} from "@/lib/departmentGrouping";
import {
  getDepartmentName,
  translateFloor,
  translateHours,
  translateText,
} from "@/lib/hospitalTranslations";

export interface PublicDepartmentFloorListProps {
  departments: readonly Department[];
  mode?: "navigate" | "arrival";
  highlightQuery?: string;
  titleTh?: string;
  titleEn?: string;
  className?: string;
  selectedDepartment?: Department | null;
  selectedDepartmentId?: number | null;
  highlightFloorKey?: string | null;
  autoScrollToSelected?: boolean;
  onNavigateToDepartment?: (dept: Department) => void;
  onSelectDepartment?: (dept: Department) => void;
}

function isDepartmentHighlighted(
  dept: Department,
  translatedName: string,
  normalizedQuery: string
): boolean {
  if (normalizedQuery.length < 2) return false;
  const candidates = [
    dept.name,
    dept.name_en,
    translatedName,
    dept.keywords,
  ];
  return candidates.some(
    (field) =>
      typeof field === "string" &&
      field.toLowerCase().includes(normalizedQuery)
  );
}

function getFloorHeaderLabel(
  group: FloorDepartmentGroup<Department>,
  lang: "th" | "en"
): string {
  if (lang === "th") return group.labelTh;
  if (group.isCustom) {
    return (
      translateFloor(group.labelEn, "en") || translateText(group.labelEn, "en")
    );
  }
  return group.labelEn;
}

function getFloorNavActionLabel(
  group: FloorDepartmentGroup<Department>,
  floorLabel: string,
  lang: "th" | "en"
): string {
  if (group.isUnspecified) {
    return lang === "en" ? "Select" : "ไปแผนกนี้";
  }
  if (lang === "th") {
    return `ไป${group.labelTh}`;
  }
  if (group.key === "B") {
    return "Go to B";
  }
  if (group.isCustom) {
    return `Go to ${floorLabel}`;
  }
  return `Go to Fl. ${group.key}`;
}

export default function PublicDepartmentFloorList({
  departments,
  mode = "navigate",
  highlightQuery = "",
  titleTh,
  titleEn,
  className = "",
  selectedDepartment = null,
  selectedDepartmentId = null,
  highlightFloorKey = null,
  autoScrollToSelected = false,
  onNavigateToDepartment,
  onSelectDepartment,
}: PublicDepartmentFloorListProps) {
  const { lang, t, translationVersion, requestTranslations } = useLanguage();
  const floorCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const userInitiatedSelectionRef = useRef<boolean>(false);

  const isArrivalMode = mode === "arrival";
  const arrivalSelectHandler = onSelectDepartment ?? onNavigateToDepartment;

  const floorGroups = useMemo(
    () => groupDepartmentsByFloor(departments),
    [departments]
  );

  const floorGroupKeys = useMemo(
    () => floorGroups.map((g) => g.key),
    [floorGroups]
  );

  const matchedSelectedDepartment = useMemo(() => {
    if (selectedDepartment) {
      const matched = findMatchingDepartment(departments, selectedDepartment);
      if (matched) return matched;
    }
    if (selectedDepartmentId != null) {
      const byId = departments.find((d) => d.id === selectedDepartmentId);
      if (byId) return byId;
    }
    return null;
  }, [departments, selectedDepartment, selectedDepartmentId]);

  const effectiveHighlightFloorKey = useMemo(() => {
    if (!isArrivalMode) return null;
    if (highlightFloorKey && highlightFloorKey.trim().length > 0) {
      return highlightFloorKey;
    }
    if (matchedSelectedDepartment) {
      return getFloorKeyForDepartment(matchedSelectedDepartment);
    }
    if (selectedDepartment) {
      return getFloorKeyForDepartment(selectedDepartment);
    }
    return null;
  }, [
    isArrivalMode,
    highlightFloorKey,
    matchedSelectedDepartment,
    selectedDepartment,
  ]);

  // Collapsible accordion state (used in "arrival" mode so non-target floors stay collapsed)
  const [expandedFloorKeys, setExpandedFloorKeys] = useState<Set<string>>(
    () =>
      new Set(
        getInitialExpandedFloorKeys(floorGroupKeys, effectiveHighlightFloorKey)
      )
  );

  // Keep the highlighted target floor expanded whenever it changes in arrival mode
  useEffect(() => {
    if (!isArrivalMode) return;
    if (!effectiveHighlightFloorKey) {
      setExpandedFloorKeys((prev) => {
        if (prev.size > 0) return prev;
        return new Set(getInitialExpandedFloorKeys(floorGroupKeys, null));
      });
      return;
    }
    setExpandedFloorKeys((prev) => {
      if (prev.has(effectiveHighlightFloorKey)) return prev;
      const next = new Set(prev);
      next.add(effectiveHighlightFloorKey);
      return next;
    });
  }, [isArrivalMode, effectiveHighlightFloorKey, floorGroupKeys]);

  // Smoothly scroll the highlighted destination floor group into view on arrival:
  // - Initial arrival/open: skip scrolling when the target is already the first floor group
  //   (prevents mobile single-scroll modals from clipping the top destination card under the header)
  //   or when the floor card is already fully visible inside its scroll container; otherwise center it.
  // - User-tapped row switch in arrival mode: gentle block: "nearest" so the list never jumps away from the user's tap
  useEffect(() => {
    if (!isArrivalMode || !autoScrollToSelected || !effectiveHighlightFloorKey) {
      return;
    }

    if (userInitiatedSelectionRef.current) {
      userInitiatedSelectionRef.current = false;
      const el = floorCardRefs.current.get(effectiveHighlightFloorKey);
      if (el && typeof el.scrollIntoView === "function") {
        try {
          el.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch {
          // Ignore scrollIntoView errors in restricted WebViews
        }
      }
      return;
    }

    if (floorGroupKeys[0] === effectiveHighlightFloorKey) {
      return;
    }

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const el = floorCardRefs.current.get(effectiveHighlightFloorKey);
        if (!el || typeof el.scrollIntoView !== "function") return;

        let scrollParent: HTMLElement | null = el.parentElement;
        while (scrollParent) {
          const overflowY = window.getComputedStyle(scrollParent).overflowY;
          if (
            (overflowY === "auto" || overflowY === "scroll") &&
            scrollParent.scrollHeight > scrollParent.clientHeight
          ) {
            const parentRect = scrollParent.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            if (
              elRect.top >= parentRect.top - 4 &&
              elRect.bottom <= parentRect.bottom + 4
            ) {
              return;
            }
            break;
          }
          scrollParent = scrollParent.parentElement;
        }

        try {
          el.scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
        } catch {
          // Ignore scrollIntoView errors in restricted WebViews
        }
      });
    });

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [
    isArrivalMode,
    autoScrollToSelected,
    effectiveHighlightFloorKey,
    floorGroupKeys,
    selectedDepartmentId,
    matchedSelectedDepartment?.id,
  ]);

  // Queue dynamic translations when viewing in non-Thai mode
  useEffect(() => {
    if (lang === "th" || departments.length === 0) return;
    const toTranslate: string[] = [];
    for (const dept of departments) {
      if (!dept.name_en && dept.name) {
        toTranslate.push(dept.name);
      }
      if (dept.operating_hours) {
        toTranslate.push(dept.operating_hours);
      }
    }
    for (const group of floorGroups) {
      if (group.isCustom && group.labelEn) {
        toTranslate.push(group.labelEn);
      }
    }
    if (toTranslate.length > 0) {
      requestTranslations(toTranslate, lang);
    }
  }, [departments, floorGroups, lang, requestTranslations]);

  const normalizedQuery = highlightQuery.trim().toLowerCase();

  const renderedGroups = useMemo(() => {
    // Include translationVersion so dynamic translation arrivals refresh rows immediately
    void translationVersion;
    return floorGroups.map((group) => {
      const floorLabel = getFloorHeaderLabel(group, lang);
      const navActionLabel = getFloorNavActionLabel(group, floorLabel, lang);
      const isHighlightedFloor =
        isArrivalMode &&
        effectiveHighlightFloorKey !== null &&
        group.key === effectiveHighlightFloorKey;
      const isExpanded = !isArrivalMode || expandedFloorKeys.has(group.key);

      return {
        group,
        floorLabel,
        navActionLabel,
        isHighlightedFloor,
        isExpanded,
        rows: group.departments.map((dept) => {
          const displayName = getDepartmentName(dept, lang);
          const displayHours = dept.operating_hours
            ? translateHours(dept.operating_hours, lang)
            : "";
          const contact = parseDepartmentContact(dept.phone);
          const isMatched = isDepartmentHighlighted(
            dept,
            displayName,
            normalizedQuery
          );
          const isSelected = Boolean(
            (matchedSelectedDepartment &&
              isSameDepartment(dept, matchedSelectedDepartment)) ||
              (selectedDepartment &&
                isSameDepartment(dept, selectedDepartment)) ||
              (selectedDepartmentId != null &&
                dept.id === selectedDepartmentId)
          );
          return {
            dept,
            displayName,
            displayHours,
            contact,
            isMatched,
            isSelected,
          };
        }),
      };
    });
  }, [
    floorGroups,
    lang,
    normalizedQuery,
    translationVersion,
    isArrivalMode,
    effectiveHighlightFloorKey,
    expandedFloorKeys,
    matchedSelectedDepartment,
    selectedDepartment,
    selectedDepartmentId,
  ]);

  if (renderedGroups.length === 0) {
    return null;
  }

  const totalCount = departments.length;
  const headerText = t(
    titleTh ?? `แผนกและคลินิกภายในอาคาร (${totalCount})`,
    titleEn ?? `Departments & Clinics in This Building (${totalCount})`
  );

  const allFloorsExpanded =
    isArrivalMode &&
    floorGroupKeys.length > 0 &&
    floorGroupKeys.every((k) => expandedFloorKeys.has(k));

  const handleToggleFloor = (floorKey: string) => {
    if (!isArrivalMode) return;
    setExpandedFloorKeys((prev) => {
      const next = new Set(prev);
      if (next.has(floorKey)) {
        next.delete(floorKey);
      } else {
        next.add(floorKey);
      }
      return next;
    });
  };

  const handleToggleAllFloors = () => {
    if (!isArrivalMode) return;
    if (allFloorsExpanded) {
      setExpandedFloorKeys(
        new Set(
          effectiveHighlightFloorKey ? [effectiveHighlightFloorKey] : []
        )
      );
    } else {
      setExpandedFloorKeys(new Set(floorGroupKeys));
    }
  };

  const handleArrivalRowSelect = (dept: Department) => {
    if (!arrivalSelectHandler) return;
    userInitiatedSelectionRef.current = true;
    arrivalSelectHandler(dept);
  };

  return (
    <section className={`space-y-2.5 ${className}`.trim()}>
      {/* Section Header (+ Expand/Collapse All button in arrival mode when > 1 floor) */}
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-bold text-[#1A2421] flex items-center gap-1.5 min-w-0">
          <Building2 className="w-4 h-4 text-[#0F766E] shrink-0" />
          <span className="truncate">{headerText}</span>
        </h3>

        {isArrivalMode && floorGroups.length > 1 && (
          <button
            type="button"
            onClick={handleToggleAllFloors}
            className="shrink-0 text-[13px] font-semibold text-[#0F766E] hover:text-[#115E59] hover:underline px-1.5 py-0.5 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {allFloorsExpanded
              ? t("ย่อชั้นอื่น", "Collapse others")
              : t("กางทุกชั้น", "Expand all")}
          </button>
        )}
      </div>

      {/* Floor Group Cards */}
      <div className="space-y-2.5">
        {renderedGroups.map(
          ({
            group,
            floorLabel,
            navActionLabel,
            isHighlightedFloor,
            isExpanded,
            rows,
          }) => {
            const headerInner = (
              <>
                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[13px] font-bold truncate ${
                      isHighlightedFloor
                        ? "bg-emerald-600 border-emerald-700 text-white shadow-2xs"
                        : "bg-emerald-100/90 border-emerald-200/80 text-emerald-800"
                    }`}
                  >
                    {floorLabel}
                  </span>
                  {isHighlightedFloor && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF2EE] border border-emerald-300 px-2 py-0.5 text-[13px] font-bold text-emerald-800 whitespace-nowrap">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span>
                        {t("ชั้นที่คุณเลือก", "Your Destination Floor")}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`text-[13px] whitespace-nowrap ${
                      isHighlightedFloor
                        ? "text-emerald-800 font-semibold"
                        : "text-[#52635D]"
                    }`}
                  >
                    {t(
                      `${rows.length} แผนก`,
                      `${rows.length} ${rows.length === 1 ? "department" : "departments"}`
                    )}
                  </span>
                  {isArrivalMode && (
                    <span
                      className={`w-4 h-4 inline-flex items-center justify-center ${
                        isHighlightedFloor
                          ? "text-emerald-700"
                          : "text-[#52635D]"
                      }`}
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </span>
                  )}
                </div>
              </>
            );

            return (
              <div
                key={`floor-group-${group.key}`}
                ref={(node) => {
                  if (node) {
                    floorCardRefs.current.set(group.key, node);
                  } else {
                    floorCardRefs.current.delete(group.key);
                  }
                }}
                className={`rounded-2xl overflow-hidden transition-colors ${
                  isHighlightedFloor
                    ? "border-[1.5px] border-emerald-500 bg-[#EFF2EE]"
                    : "border-[1.5px] border-[#B9C5BE] bg-[#EFF2EE]"
                }`}
              >
                {/* Floor Header Bar (Collapsible button in arrival mode, static header in navigate mode) */}
                {isArrivalMode ? (
                  <button
                    type="button"
                    onClick={() => handleToggleFloor(group.key)}
                    aria-expanded={isExpanded}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      isHighlightedFloor
                        ? "bg-emerald-50/90 hover:bg-emerald-100/75"
                        : "bg-slate-50 hover:bg-slate-100/80"
                    }`}
                  >
                    {headerInner}
                  </button>
                ) : (
                  <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-slate-50">
                    {headerInner}
                  </div>
                )}

                {/* Compact Split-Row Vertical Department List (Rendered when expanded) */}
                {isExpanded && (
                  <ul
                    className={`border-t divide-y ${
                      isHighlightedFloor
                        ? "border-emerald-200/80 divide-emerald-100"
                        : "border-[#C3CEC8] divide-[#C3CEC8]"
                    }`}
                  >
                    {rows.map(
                      ({
                        dept,
                        displayName,
                        displayHours,
                        contact,
                        isMatched,
                        isSelected,
                      }) => {
                        const showInlineContact =
                          isArrivalMode || Boolean(onNavigateToDepartment);
                        const isClickableArrivalRow =
                          isArrivalMode && Boolean(arrivalSelectHandler);

                        return (
                          <li
                            key={`dept-row-${group.key}-${dept.id ?? displayName}`}
                            role={isClickableArrivalRow ? "button" : undefined}
                            tabIndex={isClickableArrivalRow ? 0 : undefined}
                            aria-pressed={
                              isClickableArrivalRow ? isSelected : undefined
                            }
                            onClick={
                              isClickableArrivalRow
                                ? () => handleArrivalRowSelect(dept)
                                : undefined
                            }
                            onKeyDown={
                              isClickableArrivalRow
                                ? (e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      handleArrivalRowSelect(dept);
                                    }
                                  }
                                : undefined
                            }
                            className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                              isArrivalMode
                                ? isSelected
                                  ? "bg-emerald-50/70"
                                  : isMatched
                                  ? "bg-emerald-50/45"
                                  : isClickableArrivalRow
                                  ? "bg-[#EFF2EE] hover:bg-emerald-50/45"
                                  : "bg-[#EFF2EE]"
                                : isSelected
                                ? "bg-emerald-50/80 border-l-4 border-l-emerald-500"
                                : isMatched
                                ? "bg-emerald-50/60 border-l-2 border-l-emerald-500"
                                : ""
                            } ${
                              isClickableArrivalRow
                                ? "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600"
                                : ""
                            }`}
                          >
                            {/* Left Column: Department Name + Operating Hours (+ Contact inline when Nav/Arrival mode) */}
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-[13px] leading-snug break-words ${
                                  isSelected
                                    ? "font-bold text-emerald-950"
                                    : "font-medium text-[#1A2421]"
                                }`}
                              >
                                {displayName}
                              </p>

                              {(displayHours ||
                                (showInlineContact &&
                                  contact.kind !== "none")) && (
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] text-[#52635D]">
                                  {displayHours && (
                                    <span className="inline-flex items-center gap-1 min-w-0">
                                      <Clock className="w-3 h-3 text-[#52635D] shrink-0" />
                                      <span className="break-words">
                                        {displayHours}
                                      </span>
                                    </span>
                                  )}
                                  {showInlineContact &&
                                    contact.kind !== "none" &&
                                    (contact.kind === "callable" &&
                                    contact.telHref ? (
                                      <a
                                        href={contact.telHref}
                                        onClick={(e) => e.stopPropagation()}
                                        aria-label={t(
                                          `โทร ${contact.displayText}`,
                                          `Call ${contact.displayText}`
                                        )}
                                        className="inline-flex items-center gap-1 text-[#2D3B37] hover:text-emerald-700 transition-colors tabular-nums"
                                      >
                                        <Phone className="w-3 h-3 text-[#52635D] shrink-0" />
                                        <span>{contact.displayText}</span>
                                      </a>
                                    ) : (
                                      <span className="text-[#52635D] tabular-nums">
                                        {t(
                                          `ต่อ ${contact.displayText}`,
                                          `Ext. ${contact.displayText}`
                                        )}
                                      </span>
                                    ))}
                                </div>
                              )}
                            </div>

                            {/* Right Column: Arrival Destination Pill OR Uniform Navigate Button OR Calm Contact */}
                            {isArrivalMode ? (
                              isSelected ? (
                                <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-1 text-[13px] font-bold shadow-2xs whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {t("จุดหมายของคุณ", "Your Destination")}
                                  </span>
                                </span>
                              ) : null
                            ) : onNavigateToDepartment ? (
                              <button
                                type="button"
                                onClick={() => onNavigateToDepartment(dept)}
                                aria-pressed={isSelected}
                                aria-label={
                                  isSelected
                                    ? t(
                                        `กำลังไป ${displayName} ${floorLabel}`,
                                        `Selected destination ${displayName} ${floorLabel}`
                                      )
                                    : t(
                                        `นำทางไป ${displayName} ${floorLabel}`,
                                        `Navigate to ${displayName} ${floorLabel}`
                                      )
                                }
                                className={`shrink-0 min-h-[34px] max-w-[148px] px-2.5 py-1 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1 ${
                                  isSelected
                                    ? "bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-600 shadow-2xs"
                                    : "bg-teal-50 hover:bg-[#0F766E] text-[#0F766E] hover:text-white border border-teal-200 hover:border-[#0F766E]"
                                }`}
                              >
                                {isSelected ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">
                                      {t("กำลังไปชั้นนี้", "Going here")}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Navigation className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">
                                      {navActionLabel}
                                    </span>
                                  </>
                                )}
                              </button>
                            ) : (
                              contact.kind !== "none" && (
                                <div className="shrink-0 max-w-[44%] text-right">
                                  {contact.kind === "callable" &&
                                  contact.telHref ? (
                                    <a
                                      href={contact.telHref}
                                      onClick={(e) => e.stopPropagation()}
                                      aria-label={t(
                                        `โทร ${contact.displayText}`,
                                        `Call ${contact.displayText}`
                                      )}
                                      className="inline-flex items-center justify-end gap-1 rounded-md px-1.5 py-0.5 -mr-1.5 text-[13px] text-[#2D3B37] hover:bg-emerald-50 hover:text-emerald-700 transition-colors tabular-nums break-words text-right"
                                    >
                                      <Phone className="w-3 h-3 text-[#52635D] shrink-0" />
                                      <span>{contact.displayText}</span>
                                    </a>
                                  ) : (
                                    <span className="inline-block pt-0.5 text-[13px] text-[#52635D] leading-snug tabular-nums break-words">
                                      {t(
                                        `ต่อ ${contact.displayText}`,
                                        `Ext. ${contact.displayText}`
                                      )}
                                    </span>
                                  )}
                                </div>
                              )
                            )}
                          </li>
                        );
                      }
                    )}
                  </ul>
                )}
              </div>
            );
          }
        )}
      </div>
    </section>
  );
}
