import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RECENT_COLOR_SLOTS,
  hydrateRecentColors,
  normalizeHexColor,
  pushRecentColor,
} from "./recentColors";

const SEED_PALETTE_12 = [
  "#A61B29",
  "#EAB308",
  "#881337",
  "#4A83B4",
  "#2E7D32",
  "#65A30D",
  "#1F8A70",
  "#2563EB",
  "#6D4C41",
  "#7E3B6B",
  "#D97706",
  "#E2E8F0",
];

describe("normalizeHexColor", () => {
  it("normalizes 6-digit hex to uppercase #RRGGBB", () => {
    assert.equal(normalizeHexColor("#ffaa00"), "#FFAA00");
    assert.equal(normalizeHexColor("  #0f766e  "), "#0F766E");
  });

  it("expands 3-digit shorthand #RGB to uppercase #RRGGBB", () => {
    assert.equal(normalizeHexColor("#fa0"), "#FFAA00");
    assert.equal(normalizeHexColor("#0fC"), "#00FFCC");
  });

  it("returns null for invalid color strings", () => {
    assert.equal(normalizeHexColor(""), null);
    assert.equal(normalizeHexColor("   "), null);
    assert.equal(normalizeHexColor("red"), null);
    assert.equal(normalizeHexColor("#12345"), null);
    assert.equal(normalizeHexColor("#GGGGGG"), null);
    assert.equal(normalizeHexColor("FFAA00"), null);
    assert.equal(normalizeHexColor(null), null);
    assert.equal(normalizeHexColor(undefined), null);
  });
});

describe("pushRecentColor", () => {
  it("inserts a new color at index 0 (top-left) and evicts the last color (bottom-right), keeping exact length 12", () => {
    const next = pushRecentColor(
      SEED_PALETTE_12,
      "#38BDF8",
      DEFAULT_RECENT_COLOR_SLOTS
    );

    assert.equal(next.length, 12);
    assert.equal(next[0], "#38BDF8");
    assert.equal(next[1], "#A61B29");
    assert.equal(next[11], "#D97706");
    assert.equal(next.includes("#E2E8F0"), false);
  });

  it("moves an existing color to index 0 without duplicates and without dropping any other color", () => {
    const next = pushRecentColor(SEED_PALETTE_12, "#2563EB");

    assert.equal(next.length, 12);
    assert.equal(next[0], "#2563EB");
    assert.equal(new Set(next).size, 12);
    assert.deepEqual(next, [
      "#2563EB",
      "#A61B29",
      "#EAB308",
      "#881337",
      "#4A83B4",
      "#2E7D32",
      "#65A30D",
      "#1F8A70",
      "#6D4C41",
      "#7E3B6B",
      "#D97706",
      "#E2E8F0",
    ]);
  });

  it("matches existing colors case-insensitively (#ffaa00 matches #FFAA00) and expands #RGB", () => {
    const palette = pushRecentColor(SEED_PALETTE_12, "#FFAA00");
    assert.equal(palette[0], "#FFAA00");

    // Push another color so #FFAA00 moves to index 1
    const shifted = pushRecentColor(palette, "#112233");
    assert.equal(shifted[0], "#112233");
    assert.equal(shifted[1], "#FFAA00");

    // Lowercase #ffaa00 should promote existing #FFAA00 to index 0 without duplicating
    const promotedLower = pushRecentColor(shifted, "#ffaa00");
    assert.equal(promotedLower.length, 12);
    assert.equal(promotedLower[0], "#FFAA00");
    assert.equal(promotedLower[1], "#112233");
    assert.equal(new Set(promotedLower).size, 12);

    // Shorthand #fa0 should also match #FFAA00 without duplicating
    const promotedShort = pushRecentColor(shifted, "#fa0");
    assert.deepEqual(promotedShort, promotedLower);
  });

  it("ignores invalid colors without mutating palette order or length", () => {
    const next = pushRecentColor(SEED_PALETTE_12, "not-a-color");
    assert.deepEqual(next, SEED_PALETTE_12);
  });
});

describe("hydrateRecentColors", () => {
  it("falls back to default palette when stored JSON is missing or corrupted", () => {
    assert.deepEqual(
      hydrateRecentColors(null, SEED_PALETTE_12),
      SEED_PALETTE_12
    );
    assert.deepEqual(
      hydrateRecentColors("{invalid-json", SEED_PALETTE_12),
      SEED_PALETTE_12
    );
    assert.deepEqual(
      hydrateRecentColors(JSON.stringify({ not: "an-array" }), SEED_PALETTE_12),
      SEED_PALETTE_12
    );
  });

  it("normalizes, deduplicates, and fills missing slots from fallback to keep 12 slots", () => {
    const raw = JSON.stringify(["#ffaa00", "#FFAA00", "bad", "#fa0", "#2563eb"]);
    const hydrated = hydrateRecentColors(raw, SEED_PALETTE_12, 12);

    assert.equal(hydrated.length, 12);
    assert.equal(hydrated[0], "#FFAA00");
    assert.equal(hydrated[1], "#2563EB");
    assert.equal(hydrated[2], "#A61B29");
    assert.equal(new Set(hydrated).size, 12);
  });

  it("caps hydrated palette to maxSlots when stored array has extra items", () => {
    const extra = [...SEED_PALETTE_12, "#111111", "#222222"];
    const hydrated = hydrateRecentColors(
      JSON.stringify(extra),
      SEED_PALETTE_12,
      12
    );

    assert.equal(hydrated.length, 12);
    assert.deepEqual(hydrated, SEED_PALETTE_12);
  });
});
