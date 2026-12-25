import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyFeedbackStatusTransition,
  computeNextLastSeenFeedbackId,
  countUnicodeChars,
  FEEDBACK_MAX_ADMIN_NOTE_LENGTH,
  FEEDBACK_MAX_MESSAGE_LENGTH,
  formatAverageRating,
  formatFeedbackThaiDateTime,
  getFeedbackCategoryLabel,
  getFeedbackRateLimitMessage,
  getFeedbackStatusLabel,
  hasUnseenNewFeedback,
  parseLastSeenFeedbackId,
  validateAdminNote,
  validateFeedbackForm,
} from "./feedbackHelpers";

describe("feedbackHelpers validation & formatting", () => {
  it("validates valid feedback message in Thai and English", () => {
    const validTh = validateFeedbackForm(
      {
        message: "  คลินิกตาชั้น 4 ย้ายห้องตรวจแล้วครับ  ",
      },
      "th"
    );
    assert.equal(validTh.valid, true);
    assert.equal(validTh.trimmedMessage, "คลินิกตาชั้น 4 ย้ายห้องตรวจแล้วครับ");
    assert.deepEqual(validTh.errors, {});

    const validEn = validateFeedbackForm(
      {
        message: "Great 3D map!",
      },
      "en"
    );
    assert.equal(validEn.valid, true);
    assert.equal(validEn.trimmedMessage, "Great 3D map!");
    assert.deepEqual(validEn.errors, {});
  });

  it("rejects out-of-range message lengths in Thai and English", () => {
    const tooShortTh = validateFeedbackForm(
      { message: "   กขคง   " },
      "th"
    );
    assert.equal(tooShortTh.valid, false);
    assert.match(tooShortTh.errors.message ?? "", /อย่างน้อย 5/);

    const tooShortEn = validateFeedbackForm(
      { message: "   abcd   " },
      "en"
    );
    assert.equal(tooShortEn.valid, false);
    assert.match(tooShortEn.errors.message ?? "", /at least 5/i);

    const tooLongTh = validateFeedbackForm(
      {
        message: "ก".repeat(FEEDBACK_MAX_MESSAGE_LENGTH + 1),
      },
      "th"
    );
    assert.equal(tooLongTh.valid, false);
    assert.match(tooLongTh.errors.message ?? "", /1,000/);

    const tooLongEn = validateFeedbackForm(
      {
        message: "a".repeat(FEEDBACK_MAX_MESSAGE_LENGTH + 1),
      },
      "en"
    );
    assert.equal(tooLongEn.valid, false);
    assert.match(tooLongEn.errors.message ?? "", /1,000/);
  });

  it("validates admin notes up to 500 Unicode characters", () => {
    assert.equal(validateAdminNote(""), null);
    assert.equal(
      validateAdminNote("ก".repeat(FEEDBACK_MAX_ADMIN_NOTE_LENGTH)),
      null
    );
    assert.ok(
      validateAdminNote("ก".repeat(FEEDBACK_MAX_ADMIN_NOTE_LENGTH + 1)) !== null
    );
  });

  it("counts Unicode characters accurately", () => {
    assert.equal(countUnicodeChars(""), 0);
    assert.equal(countUnicodeChars("สวัสดี"), 6);
  });

  it("formats timestamps in Asia/Bangkok timezone with Buddhist Era year", () => {
    // 2026-12-24T08:40:00Z => 2026-12-24 15:40 Bangkok (2569 BE)
    assert.equal(
      formatFeedbackThaiDateTime("2026-12-24T08:40:00Z"),
      "24 ธ.ค. 2569 15:40 น."
    );
    // 2026-12-24T17:30:00Z => 2026-12-25 00:30 Bangkok (crosses midnight UTC->BKK)
    assert.equal(
      formatFeedbackThaiDateTime("2026-12-24T17:30:00Z"),
      "25 ธ.ค. 2569 00:30 น."
    );
    assert.equal(formatFeedbackThaiDateTime(""), "-");
  });

  it("formats average rating and bilingual labels cleanly", () => {
    assert.equal(formatAverageRating(4.46, 12), "4.5 / 5");
    assert.equal(formatAverageRating(null, 0), "-");
    assert.equal(formatAverageRating(4.5, 0), "-");

    assert.equal(getFeedbackCategoryLabel("map_data", "th"), "ข้อมูลอาคาร / แผนกไม่ตรง");
    assert.equal(getFeedbackCategoryLabel("map_data", "en"), "Building / Dept Info");
    assert.equal(getFeedbackStatusLabel("in_progress", "th"), "กำลังดำเนินการ");
    assert.equal(getFeedbackStatusLabel("resolved", "en"), "Resolved");

    assert.match(getFeedbackRateLimitMessage("th"), /ถี่เกินไป/);
    assert.match(getFeedbackRateLimitMessage("en"), /too frequently/i);
  });

  it("transitions dashboard summary status counters accurately without negatives", () => {
    const base = {
      total: 5,
      new_count: 2,
      in_progress_count: 2,
      resolved_count: 1,
      avg_rating: 4.2,
      rated_count: 4,
    };
    const afterProgress = applyFeedbackStatusTransition(
      base,
      "new",
      "in_progress"
    );
    assert.equal(afterProgress.new_count, 1);
    assert.equal(afterProgress.in_progress_count, 3);
    assert.equal(afterProgress.resolved_count, 1);
    assert.equal(afterProgress.total, 5);

    const afterResolved = applyFeedbackStatusTransition(
      afterProgress,
      "in_progress",
      "resolved"
    );
    assert.equal(afterResolved.in_progress_count, 2);
    assert.equal(afterResolved.resolved_count, 2);

    // No-op transition returns equivalent counts
    const same = applyFeedbackStatusTransition(afterResolved, "resolved", "resolved");
    assert.deepEqual(same, afterResolved);
  });

  it("tracks unseen sidebar feedback dot accurately and clears after admin checks", () => {
    assert.equal(parseLastSeenFeedbackId(null), 0);
    assert.equal(parseLastSeenFeedbackId("abc"), 0);
    assert.equal(parseLastSeenFeedbackId("11"), 11);

    // New feedback #11 exists and admin has never checked -> show dot
    assert.equal(hasUnseenNewFeedback(11, 5, 0), true);

    // Admin enters /admin/feedback -> mark #11 as seen -> dot disappears
    const seenAfterCheck = computeNextLastSeenFeedbackId(0, 11);
    assert.equal(seenAfterCheck, 11);
    assert.equal(hasUnseenNewFeedback(11, 5, seenAfterCheck), false);

    // A newer feedback #12 arrives later -> dot reappears
    assert.equal(hasUnseenNewFeedback(12, 6, seenAfterCheck), true);

    // No pending new items -> dot stays off
    assert.equal(hasUnseenNewFeedback(12, 0, 0), false);
  });
});
