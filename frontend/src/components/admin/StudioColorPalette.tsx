"use client";

import React, { useEffect, useRef } from "react";
import { normalizeHexColor } from "@/utils/recentColors";

export interface StudioColorPaletteProps {
  /** Current color of the selected 3D block/element */
  currentColor: string;
  /** Fixed-size MRU color list ordered newest (index 0, top-left) to oldest (last, bottom-right) */
  recentColors: readonly string[];
  /** Optional map of normalized `#RRGGBB` hex -> human-readable Thai label */
  presetLabels?: Readonly<Record<string, string>>;
  /** Label shown above the swatch grid */
  title?: string;
  /** Disable color picker and swatches (e.g. when locked, read-only, or 0 items checked) */
  disabled?: boolean;
  /** Called right when the user clicks the native color picker (e.g., to push an undo snapshot) */
  onBeforePick?: () => void;
  /** Called continuously during color-wheel drag for instant live preview (does NOT push MRU) */
  onPreviewColor: (color: string) => void;
  /** Called when the user explicitly clicks a swatch button */
  onSelectSwatch: (color: string) => void;
  /** Called only when a color selection is finalized (swatch click, native picker change/blur/unmount) */
  onCommitRecentColor: (color: string) => void;
}

export default function StudioColorPalette({
  currentColor,
  recentColors,
  presetLabels,
  title = "สีบล็อก (โทนสีแผนผัง รพ.)",
  disabled = false,
  onBeforePick,
  onPreviewColor,
  onSelectSwatch,
  onCommitRecentColor,
}: StudioColorPaletteProps) {
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const pendingColorRef = useRef<string | null>(null);
  const hasPendingPickRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  // Keep latest commit callback in a ref so the native `change` listener
  // is never detached/re-attached while dragging the color wheel.
  const onCommitRecentColorRef = useRef(onCommitRecentColor);
  onCommitRecentColorRef.current = onCommitRecentColor;

  useEffect(() => {
    if (disabled) {
      hasPendingPickRef.current = false;
      pendingColorRef.current = null;
    }
  }, [disabled]);

  const commitPickedColor = (rawColor: string | null) => {
    hasPendingPickRef.current = false;
    pendingColorRef.current = null;
    if (disabledRef.current || !rawColor) return;
    const normalized = normalizeHexColor(rawColor);
    if (normalized) {
      onCommitRecentColorRef.current(normalized);
    }
  };

  useEffect(() => {
    const inputEl = colorInputRef.current;
    if (!inputEl) return;

    const handleNativeChange = () => {
      if (disabledRef.current) {
        hasPendingPickRef.current = false;
        pendingColorRef.current = null;
        return;
      }
      commitPickedColor(inputEl.value);
    };

    inputEl.addEventListener("change", handleNativeChange);
    return () => {
      inputEl.removeEventListener("change", handleNativeChange);
      // Unmount flush: if the user dragged the color wheel and clicked away
      // (unmounting the inspector before `change`/`blur` fired), preserve the final color.
      if (
        !disabledRef.current &&
        hasPendingPickRef.current &&
        pendingColorRef.current
      ) {
        commitPickedColor(pendingColorRef.current);
      }
    };
  }, []);

  const normalizedCurrent = normalizeHexColor(currentColor);
  const pickerValue = normalizedCurrent ?? "#64748B";

  return (
    <div className={`space-y-2 ${disabled ? "opacity-50" : ""}`}>
      <div className="flex items-center justify-between text-xs font-bold text-slate-700">
        <span>{title}</span>
        <input
          ref={colorInputRef}
          type="color"
          value={pickerValue}
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            onBeforePick?.();
          }}
          onChange={(e) => {
            if (disabled) return;
            const nextColor = e.target.value;
            pendingColorRef.current = nextColor;
            hasPendingPickRef.current = true;
            onPreviewColor(nextColor);
          }}
          onBlur={() => {
            if (
              !disabled &&
              hasPendingPickRef.current &&
              pendingColorRef.current
            ) {
              commitPickedColor(pendingColorRef.current);
            }
          }}
          className={`w-7 h-6 rounded border border-slate-200 ${
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          }`}
          aria-label="เลือกสีบล็อกอิสระ"
        />
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {recentColors.map((rawColor) => {
          const normalizedSwatch = normalizeHexColor(rawColor) ?? rawColor;
          const isActive =
            normalizedCurrent !== null &&
            normalizedCurrent === normalizedSwatch;
          const presetLabel = presetLabels?.[normalizedSwatch];
          const tooltip = presetLabel
            ? `${presetLabel} (${normalizedSwatch})`
            : normalizedSwatch;

          return (
            <button
              key={normalizedSwatch}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                // Cancel any pending picker drag state before applying swatch
                hasPendingPickRef.current = false;
                pendingColorRef.current = null;
                onSelectSwatch(normalizedSwatch);
                onCommitRecentColorRef.current(normalizedSwatch);
              }}
              title={tooltip}
              aria-label={`เลือกสี ${tooltip}`}
              aria-pressed={isActive}
              className={`h-7 rounded-lg border-2 transition-transform ${
                disabled
                  ? "border-slate-200 cursor-not-allowed"
                  : isActive
                    ? "border-sky-600 scale-105 cursor-pointer"
                    : "border-slate-200 hover:scale-105 cursor-pointer"
              }`}
              style={{ backgroundColor: normalizedSwatch }}
            />
          );
        })}
      </div>
    </div>
  );
}
