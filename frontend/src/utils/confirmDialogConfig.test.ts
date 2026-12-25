import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONFIRM_DIALOG_CLASSES,
  getConfirmVariantConfig,
  resolveConfirmVariant,
} from "./confirmDialogConfig";

describe("confirmDialogConfig", () => {
  it("normalizes variants including undefined default and info alias", () => {
    assert.equal(resolveConfirmVariant(undefined), "danger");
    assert.equal(resolveConfirmVariant("danger"), "danger");
    assert.equal(resolveConfirmVariant("warning"), "warning");
    assert.equal(resolveConfirmVariant("primary"), "primary");
    assert.equal(resolveConfirmVariant("info"), "primary");
  });

  it("returns semantic styles and default icons for each variant", () => {
    const danger = getConfirmVariantConfig("danger");
    assert.equal(danger.normalizedVariant, "danger");
    assert.equal(danger.iconKey, "trash");
    assert.equal(danger.iconWrapClass, "bg-rose-50 border-rose-200 text-rose-600");
    assert.equal(danger.confirmButtonClass, "bg-rose-600 hover:bg-rose-700");
    assert.equal(danger.defaultConfirmLabel, "ยืนยันการลบ");

    const warning = getConfirmVariantConfig("warning");
    assert.equal(warning.normalizedVariant, "warning");
    assert.equal(warning.iconKey, "alert");
    assert.equal(
      warning.iconWrapClass,
      "bg-amber-50 border-amber-200 text-amber-600"
    );
    assert.equal(warning.confirmButtonClass, "bg-amber-600 hover:bg-amber-700");
    assert.equal(warning.defaultConfirmLabel, "ยืนยันดำเนินการ");

    const primary = getConfirmVariantConfig("primary");
    assert.equal(primary.normalizedVariant, "primary");
    assert.equal(primary.iconKey, "check");
    assert.equal(
      primary.iconWrapClass,
      "bg-[#E6F3EF] border-[#BFE0D7] text-[#0D665F]"
    );
    assert.equal(
      primary.confirmButtonClass,
      "bg-[#0D665F] hover:bg-[#0A524C]"
    );
    assert.equal(primary.defaultConfirmLabel, "ยืนยัน");

    const info = getConfirmVariantConfig("info");
    assert.deepEqual(info, primary);
  });

  it("supports explicit icon overrides without altering variant colors", () => {
    const logoutCfg = getConfirmVariantConfig("warning", "logout");
    assert.equal(logoutCfg.normalizedVariant, "warning");
    assert.equal(logoutCfg.iconKey, "logout");
    assert.equal(
      logoutCfg.iconWrapClass,
      "bg-amber-50 border-amber-200 text-amber-600"
    );

    const rollbackCfg = getConfirmVariantConfig("danger", "alert");
    assert.equal(rollbackCfg.normalizedVariant, "danger");
    assert.equal(rollbackCfg.iconKey, "alert");
    assert.equal(
      rollbackCfg.iconWrapClass,
      "bg-rose-50 border-rose-200 text-rose-600"
    );

    const helpCfg = getConfirmVariantConfig("info", "help");
    assert.equal(helpCfg.normalizedVariant, "primary");
    assert.equal(helpCfg.iconKey, "help");
    assert.equal(
      helpCfg.confirmButtonClass,
      "bg-[#0D665F] hover:bg-[#0A524C]"
    );
  });

  it("exposes standardized layout and typography classes", () => {
    assert.match(CONFIRM_DIALOG_CLASSES.backdrop, /bg-slate-900\/45/);
    assert.match(CONFIRM_DIALOG_CLASSES.backdrop, /backdrop-blur-xs/);
    assert.match(CONFIRM_DIALOG_CLASSES.panel, /max-w-\[440px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.panel, /border-\[#D4DDD8\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.headerRow, /flex items-start gap-3\.5/);
    assert.match(CONFIRM_DIALOG_CLASSES.iconBox, /w-10 h-10 rounded-xl border/);
    assert.match(CONFIRM_DIALOG_CLASSES.title, /min-w-0 flex-1/);
    assert.match(CONFIRM_DIALOG_CLASSES.title, /text-\[19px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.title, /text-\[#15221E\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.description, /text-\[15px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.description, /text-\[#475569\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.cancelButton, /min-h-\[42px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.cancelButton, /text-\[15px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.confirmButtonBase, /min-h-\[42px\]/);
    assert.match(CONFIRM_DIALOG_CLASSES.confirmButtonBase, /text-\[15px\]/);
  });
});
