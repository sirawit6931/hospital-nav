"use client";

import { useEffect, useRef, useState } from "react";

interface InlineNumberInputProps {
  value: number;
  onCommit: (nextValue: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  precision?: number;
  ariaLabel: string;
  className?: string;
}

function formatDisplayNumber(val: number, precision: number): string {
  if (!Number.isFinite(val)) return "0";
  const rounded = Number(val.toFixed(precision));
  return String(rounded);
}

/**
 * Figma/Linear-style click-to-type numeric readout.
 * Renders as a crisp tabular readout when idle and converts to a focused,
 * auto-selected numeric input on click. Stops keyboard event propagation
 * so typing never triggers global canvas/map hotkeys.
 */
export default function InlineNumberInput({
  value,
  onCommit,
  min,
  max,
  precision = 1,
  unit = "",
  ariaLabel,
  className = "",
}: InlineNumberInputProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const startEditing = () => {
    cancelledRef.current = false;
    setDraft(formatDisplayNumber(value, precision));
    setEditing(true);
  };

  const commitValue = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setEditing(false);
      return;
    }
    const normalized = draft.trim().replace(",", ".");
    const parsed = Number(normalized);
    if (normalized !== "" && Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, parsed));
      const finalVal = Number(clamped.toFixed(precision));
      if (finalVal !== Number(value.toFixed(precision))) {
        onCommit(finalVal);
      }
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitValue}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            commitValue();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelledRef.current = true;
            setEditing(false);
          }
        }}
        className={`w-16 h-6 px-1.5 text-right text-xs font-medium tabular-nums text-slate-900 rounded border border-teal-600 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15 ${className}`}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      title="คลิกเพื่อพิมพ์ค่าตัวเลข"
      aria-label={`${ariaLabel}: ${formatDisplayNumber(value, precision)}${unit}`}
      className={`text-xs font-medium tabular-nums text-slate-700 px-1.5 py-0.5 rounded border border-transparent hover:border-slate-200 hover:bg-slate-50 cursor-text transition ${className}`}
    >
      {formatDisplayNumber(value, precision)}
      {unit}
    </button>
  );
}
