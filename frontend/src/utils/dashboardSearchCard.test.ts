import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatSearchTargetTypeLabel,
  getPopularSearchCardMeta,
} from "../lib/dashboardSearchCard";

describe("dashboardSearchCard helpers", () => {
  it("formats target_type into Thai labels with safe fallback", () => {
    assert.equal(formatSearchTargetTypeLabel("building"), "อาคาร");
    assert.equal(formatSearchTargetTypeLabel("DEPARTMENT"), "แผนก");
    assert.equal(formatSearchTargetTypeLabel("service"), "จุดบริการ");
    assert.equal(formatSearchTargetTypeLabel("unknown"), "อาคาร");
    assert.equal(formatSearchTargetTypeLabel(""), "อาคาร");
  });

  it("extracts popular selected search items and count cleanly without zero-result fields", () => {
    const empty = getPopularSearchCardMeta(null);
    assert.deepEqual(empty.popularItems, []);
    assert.equal(empty.popularCount, 0);

    const populated = getPopularSearchCardMeta({
      top_selected_searches: [
        {
          label: "อาคารร่มเย็น (ตึก 10 ชั้น)",
          target_type: "building",
          count: 14,
          last_seen_at: "2026-12-25T10:00:00+07:00",
        },
        {
          label: "คลินิกตา",
          target_type: "department",
          count: 9,
          last_seen_at: "2026-12-25T09:30:00+07:00",
        },
      ],
    });

    assert.equal(populated.popularCount, 2);
    assert.equal(populated.popularItems[0].label, "อาคารร่มเย็น (ตึก 10 ชั้น)");
    assert.equal(populated.popularItems[1].target_type, "department");
  });
});
