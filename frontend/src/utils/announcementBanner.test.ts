import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

// Node strips types from .ts but needs JSX compilation to import the banner.
// The project's Node typings predate the synchronous hooks used by the test runner.
type Load = (url: string, context: unknown) => unknown;
const { registerHooks } = createRequire(import.meta.url)("node:module") as {
  registerHooks(options: { load(url: string, context: unknown, nextLoad: Load): unknown }): {
    deregister(): void;
  };
};
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      fileName: url,
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
const { bannerReducer, resolveHorizontalSwipeDelta } = await import("../components/AnnouncementBanner");
hooks.deregister();

const first = { activeAnnouncementIndex: 0, activeImageIndex: 0 };
const next = { type: "announcement", delta: 1, total: 3 } as const;
const photo = { type: "image", delta: 1, total: 3 } as const;

test("เปลี่ยนประกาศในคลิกเดียวจากรูปแรกและรูปกลาง พร้อมกลับไปรูปแรก", () => {
  const second = { activeAnnouncementIndex: 1, activeImageIndex: 0 };
  assert.deepEqual(bannerReducer(first, next), second);
  assert.deepEqual(bannerReducer(bannerReducer(first, photo), next), second);
});

test("เลื่อนรูปวนได้ทั้งสองทิศโดยไม่เปลี่ยนประกาศ", () => {
  const start = { activeAnnouncementIndex: 1, activeImageIndex: 0 };
  const last = bannerReducer(start, { ...photo, delta: -1 });
  assert.deepEqual(last, { activeAnnouncementIndex: 1, activeImageIndex: 2 });
  assert.deepEqual(bannerReducer(last, photo), start);
  assert.deepEqual(bannerReducer(start, { ...photo, total: 0 }), start);
});

test("ย้อนประกาศ วนกลับ และเลือกจากจุด จะเริ่มที่รูปแรก", () => {
  const middle = bannerReducer(first, photo);
  const last = bannerReducer(middle, { ...next, delta: -1 });
  assert.deepEqual(last, { activeAnnouncementIndex: 2, activeImageIndex: 0 });
  assert.deepEqual(bannerReducer(last, next), first);
  assert.deepEqual(bannerReducer(middle, { type: "select", index: 2 }), last);
});

test("ปัดนิ้วแนวนอนเกิน 40px เปลี่ยนรูปได้ แต่ปัดสั้นหรือเลื่อนแนวตั้งจะไม่ทริกเกอร์", () => {
  assert.equal(resolveHorizontalSwipeDelta(200, 100, 150, 110), 1);
  assert.equal(resolveHorizontalSwipeDelta(100, 100, 145, 105), -1);
  assert.equal(resolveHorizontalSwipeDelta(200, 100, 170, 105), 0);
  assert.equal(resolveHorizontalSwipeDelta(200, 100, 150, 160), 0);
  assert.equal(resolveHorizontalSwipeDelta(200, 100, 160, 140), 0);
});
