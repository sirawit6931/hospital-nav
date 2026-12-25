"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/contexts/LanguageContext";

export type SheetDetent = "peek" | "half" | "full";

interface MobileBottomSheetProps {
  detent: SheetDetent;
  onChangeDetent: (next: SheetDetent) => void;
  peekHeightPx?: number;
  topClearancePx?: number;
  noBodyPadding?: boolean;
  headerContent?: React.ReactNode;
  stickySubHeader?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Draggable 3-detent bottom sheet modeled after iOS Apple Maps / Google Maps.
 * - Strictly caps height below the top floating search bar (100dvh - topClearancePx)
 * - Isolates Fixed Header + Sticky Sub-Header (shrink-0) from Scrollable Body (flex-1 min-h-0 overflow-y-auto overscroll-contain)
 * - Restricts sheet drag gestures to the Drag Handle / Header, plus pull-down when body scrollTop === 0
 * - Includes safe-area-inset-bottom padding for iOS Safari / Android Chrome browser bars
 */
export default function MobileBottomSheet({
  detent,
  onChangeDetent,
  peekHeightPx = 108,
  topClearancePx = 80,
  noBodyPadding = false,
  headerContent,
  stickySubHeader,
  children,
}: MobileBottomSheetProps) {
  const { t } = useLanguage();
  const [viewportH, setViewportH] = useState<number>(800);
  const [dragTranslateY, setDragTranslateY] = useState<number | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    startTranslateY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    moved: boolean;
  }>({
    active: false,
    startY: 0,
    startTranslateY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    moved: false,
  });

  // Track body touch pull-down only when scrollTop === 0
  const bodyPullRef = useRef<{
    tracking: boolean;
    engaged: boolean;
    startX: number;
    startY: number;
    startTranslateY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
  }>({
    tracking: false,
    engaged: false,
    startX: 0,
    startY: 0,
    startTranslateY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
  });

  useEffect(() => {
    const updateH = () => {
      const h = window.visualViewport?.height || window.innerHeight || 800;
      setViewportH(Math.round(h));
    };
    updateH();
    window.addEventListener("resize", updateH);
    window.visualViewport?.addEventListener("resize", updateH);
    return () => {
      window.removeEventListener("resize", updateH);
      window.visualViewport?.removeEventListener("resize", updateH);
    };
  }, []);

  // Strict top boundary: never overlaps the floating search bar (topClearancePx = 80px default)
  const fullHeightPx = Math.max(
    300,
    Math.min(Math.round(viewportH * 0.88), viewportH - topClearancePx)
  );
  const halfHeightPx = Math.min(
    Math.round(viewportH * 0.5),
    fullHeightPx - 80
  );
  const safePeekPx = Math.min(peekHeightPx, Math.max(76, halfHeightPx - 40));

  const getTranslateForDetent = useCallback(
    (d: SheetDetent): number => {
      if (d === "full") return 0;
      if (d === "half") return Math.max(0, fullHeightPx - halfHeightPx);
      return Math.max(0, fullHeightPx - safePeekPx);
    },
    [fullHeightPx, halfHeightPx, safePeekPx]
  );

  const currentTranslateY =
    dragTranslateY !== null ? dragTranslateY : getTranslateForDetent(detent);

  const finishDrag = useCallback(
    (finalT: number, velocityY: number) => {
      setDragTranslateY(null);

      const tFull = getTranslateForDetent("full");
      const tHalf = getTranslateForDetent("half");
      const tPeek = getTranslateForDetent("peek");

      // Fast flick gesture overrides pure distance
      if (velocityY < -0.45) {
        onChangeDetent(detent === "peek" ? "half" : "full");
        return;
      }
      if (velocityY > 0.45) {
        onChangeDetent(detent === "full" ? "half" : "peek");
        return;
      }

      // Snap to nearest detent
      const candidates: { key: SheetDetent; dist: number }[] = [
        { key: "full", dist: Math.abs(finalT - tFull) },
        { key: "half", dist: Math.abs(finalT - tHalf) },
        { key: "peek", dist: Math.abs(finalT - tPeek) },
      ];
      candidates.sort((a, b) => a.dist - b.dist);
      onChangeDetent(candidates[0].key);
    },
    [detent, getTranslateForDetent, onChangeDetent]
  );

  // Header & Drag Handle pointer handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select")) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    const startT = getTranslateForDetent(detent);
    dragStateRef.current = {
      active: true,
      startY: e.clientY,
      startTranslateY: startT,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      moved: false,
    };
    setDragTranslateY(startT);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocityY = (e.clientY - st.lastY) / dt;
    st.lastY = e.clientY;
    st.lastTime = now;

    const deltaY = e.clientY - st.startY;
    if (Math.abs(deltaY) > 4) st.moved = true;

    const maxT = getTranslateForDetent("peek");
    const rawT = st.startTranslateY + deltaY;
    // Strict upper clamp at 0 so sheet NEVER slides up over the search bar
    const clampedT =
      rawT < 0
        ? 0
        : rawT > maxT
        ? maxT + (rawT - maxT) * 0.16
        : rawT;

    setDragTranslateY(clampedT);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;
    st.active = false;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const finalT = dragTranslateY ?? getTranslateForDetent(detent);
    finishDrag(finalT, st.velocityY);
  };

  // Scrollable body touch pull-down ONLY when scrollTop === 0 and swiping down
  const handleBodyTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1 || detent === "peek") return;
    const scrollEl = bodyScrollRef.current;
    if (!scrollEl || scrollEl.scrollTop > 0) {
      bodyPullRef.current.tracking = false;
      return;
    }
    const touch = e.touches[0];
    bodyPullRef.current = {
      tracking: true,
      engaged: false,
      startX: touch.clientX,
      startY: touch.clientY,
      startTranslateY: getTranslateForDetent(detent),
      lastY: touch.clientY,
      lastTime: performance.now(),
      velocityY: 0,
    };
  };

  const handleBodyTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = bodyPullRef.current;
    if (!st.tracking || e.touches.length !== 1) return;

    const touch = e.touches[0];
    const deltaX = touch.clientX - st.startX;
    const deltaY = touch.clientY - st.startY;

    if (!st.engaged) {
      // If user scrolls up or horizontally, let native scroll handle it completely
      if (deltaY < -4 || Math.abs(deltaX) > Math.abs(deltaY)) {
        st.tracking = false;
        return;
      }
      // Engage downward pull only if scrollTop is still 0 and clearly pulling down
      if (deltaY > 10 && (bodyScrollRef.current?.scrollTop ?? 0) <= 0) {
        st.engaged = true;
      } else {
        return;
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocityY = (touch.clientY - st.lastY) / dt;
    st.lastY = touch.clientY;
    st.lastTime = now;

    const maxT = getTranslateForDetent("peek");
    const rawT = st.startTranslateY + Math.max(0, deltaY);
    const clampedT = rawT > maxT ? maxT + (rawT - maxT) * 0.16 : rawT;
    setDragTranslateY(clampedT);
  };

  const handleBodyTouchEnd = () => {
    const st = bodyPullRef.current;
    if (!st.tracking) return;
    st.tracking = false;
    if (!st.engaged) return;
    st.engaged = false;

    const finalT = dragTranslateY ?? getTranslateForDetent(detent);
    finishDrag(finalT, st.velocityY);
  };

  const isDragging = dragTranslateY !== null;

  return (
    <div
      data-mobile-bottom-sheet="true"
      style={{
        height: `${fullHeightPx}px`,
        maxHeight: `calc(100dvh - ${topClearancePx}px)`,
        transform: `translate3d(0, ${Math.round(currentTranslateY)}px, 0)`,
      }}
      className={`fixed inset-x-0 bottom-0 z-[500] md:hidden bg-[#ECEFE9] rounded-t-[24px] border-t-[1.5px] border-[#B2BFB8] shadow-[0_-4px_18px_rgba(15,23,42,0.08)] flex flex-col overflow-hidden will-change-transform ${
        isDragging
          ? ""
          : "transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
      }`}
    >
      {/* Zone 1: Fixed Draggable Handle & Header Region (shrink-0) */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{ touchAction: "none" }}
        className={`shrink-0 pt-2.5 px-4 select-none cursor-grab active:cursor-grabbing bg-[#F7F8F5] ${
          headerContent ? "pb-2" : "pb-2"
        }`}
      >
        <div className={`flex justify-center ${headerContent ? "pb-2" : "pb-0"}`}>
          <button
            type="button"
            onClick={() =>
              onChangeDetent(
                detent === "peek" ? "half" : detent === "half" ? "full" : "peek"
              )
            }
            aria-label={t("ปรับระดับแผงข้อมูล", "Resize bottom sheet")}
            className="w-10 h-1.5 rounded-full bg-slate-300/90 hover:bg-slate-400 transition-colors cursor-pointer"
          />
        </div>
        {headerContent}
      </div>

      {/* Zone 2: Fixed Sub-Header (e.g. Category Filter Tabs — never scrolls away) */}
      {stickySubHeader && detent !== "peek" && (
        <div className="shrink-0 px-4 pt-1 pb-2.5 border-b border-[#C3CEC8] bg-[#F7F8F5]">
          {stickySubHeader}
        </div>
      )}

      {/* Zone 3: Isolated Scrollable Body with iOS/Android Safe Area Bottom Padding */}
      <div
        ref={bodyScrollRef}
        data-panel-scroll-container="true"
        onTouchStart={handleBodyTouchStart}
        onTouchMove={handleBodyTouchMove}
        onTouchEnd={handleBodyTouchEnd}
        onTouchCancel={handleBodyTouchEnd}
        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(1.25rem+env(safe-area-inset-bottom))] ${
          noBodyPadding ? "px-0" : "px-4 pt-3"
        } ${
          detent === "peek" ? "opacity-0 pointer-events-none" : "opacity-100"
        } transition-opacity duration-200`}
      >
        {children}
      </div>
    </div>
  );
}
