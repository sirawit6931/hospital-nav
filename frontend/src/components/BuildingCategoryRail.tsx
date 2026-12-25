"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { bindHorizontalWheel } from "@/lib/horizontalWheel";

const arrowClass =
  "pointer-events-auto flex items-center justify-center w-7 h-7 rounded-full bg-[#F7F8F5] border border-[#A9B7B0] shadow-sm hover:bg-[#E7ECE8] text-slate-600 cursor-pointer";

export default function BuildingCategoryRail({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const railRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const drag = useRef<{ id: number; x: number; left: number } | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const el = railRef.current;
    const row = rowRef.current;
    if (!el || !row) return;

    function updateEdges() {
      if (!el) return;
      setCanScrollLeft(el.scrollLeft > 1);
      setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    }

    const unbindWheel = bindHorizontalWheel(el);
    el.addEventListener("scroll", updateEdges);
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    // The intrinsic row width changes with category counts, labels and fonts.
    observer.observe(row);
    return () => {
      unbindWheel();
      el.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="relative min-w-0">
      <div
        ref={railRef}
        className="overflow-x-auto no-scrollbar scroll-px-9 select-none pb-0.5"
        onPointerDown={(e) => {
          dragged.current = false;
          const el = e.currentTarget;
          if (e.pointerType !== "mouse" || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
          drag.current = { id: e.pointerId, x: e.clientX, left: el.scrollLeft };
          // Capture on the chip so a stationary click still reaches its button.
          const button = (e.target as Element).closest("button");
          (button ?? el).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (e.pointerType !== "mouse" || start?.id !== e.pointerId) return;
          const dx = e.clientX - start.x;
          if (!dragged.current && Math.abs(dx) <= 6) return;
          dragged.current = true;
          e.currentTarget.scrollLeft = start.left - dx;
        }}
        onPointerUp={(e) => {
          if (e.pointerType === "mouse") drag.current = null;
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.id === e.pointerId) drag.current = null;
        }}
        onClickCapture={(e) => {
          if (dragged.current && e.detail > 0) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          (e.target as Element).closest("button")?.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
            inline: "nearest",
          });
        }}
      >
        <div ref={rowRef} className="flex w-max items-center gap-1.5">
          {children}
        </div>
      </div>
      {canScrollLeft && (
        <div className="pointer-events-none absolute inset-y-0 left-0 flex w-11 items-center bg-linear-to-r from-[#F7F8F5] via-[#F7F8F5]/90 to-transparent">
          <button
            type="button"
            aria-label={t("เลื่อนหมวดหมู่ไปทางซ้าย", "Scroll categories left")}
            className={arrowClass}
            onClick={() => railRef.current?.scrollBy({ left: -180, behavior: "smooth" })}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      )}
      {canScrollRight && (
        <div className="pointer-events-none absolute inset-y-0 right-0 flex w-11 items-center justify-end bg-linear-to-l from-[#F7F8F5] via-[#F7F8F5]/90 to-transparent">
          <button
            type="button"
            aria-label={t("เลื่อนหมวดหมู่ไปทางขวา", "Scroll categories right")}
            className={arrowClass}
            onClick={() => railRef.current?.scrollBy({ left: 180, behavior: "smooth" })}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
