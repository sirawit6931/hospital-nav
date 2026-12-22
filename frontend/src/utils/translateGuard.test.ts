import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractTranslateClientIp,
  isSameOriginTranslateRequest,
  validateTranslateLanguages,
} from "../lib/translateGuard";

describe("translateGuard language allowlist", () => {
  it("allows only th and en pairs (case-insensitive) and defaults to th -> en", () => {
    assert.deepEqual(validateTranslateLanguages(undefined, undefined), {
      ok: true,
      from: "th",
      to: "en",
    });
    assert.deepEqual(validateTranslateLanguages("th", "en"), {
      ok: true,
      from: "th",
      to: "en",
    });
    assert.deepEqual(validateTranslateLanguages("EN", "TH"), {
      ok: true,
      from: "en",
      to: "th",
    });
  });

  it("rejects arbitrary 2-letter language codes and invalid values", () => {
    for (const [from, to] of [
      ["fr", "en"],
      ["th", "ja"],
      ["de", "es"],
      ["zh", "en"],
      ["12", "en"],
      [123, "en"],
    ]) {
      const res = validateTranslateLanguages(from, to);
      assert.equal(res.ok, false, `Expected (${String(from)}, ${String(to)}) to fail`);
    }
  });
});

describe("translateGuard same-origin check", () => {
  it("rejects requests missing both Origin and Referer (blocks curl abuse)", () => {
    const headers = new Headers({
      host: "nav.sknhospital.go.th",
      "sec-fetch-site": "none",
    });
    assert.equal(isSameOriginTranslateRequest(headers), false);
  });

  it("rejects Origin: null and explicit cross-site fetches", () => {
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          origin: "null",
        })
      ),
      false
    );
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "sec-fetch-site": "cross-site",
        })
      ),
      false
    );
  });

  it("allows localhost, 127.0.0.1 on the same port, and rejects mismatched ports", () => {
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          origin: "http://localhost:3000",
        })
      ),
      true
    );
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          origin: "http://127.0.0.1:3000",
        })
      ),
      true
    );
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          origin: "http://localhost:4000",
        })
      ),
      false
    );
  });

  it("allows LAN IPv4 addresses for mobile Wi-Fi testing", () => {
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "192.168.1.50:3000",
          origin: "http://192.168.1.50:3000",
        })
      ),
      true
    );
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "192.168.1.50:3000",
          origin: "http://192.168.1.99:3000",
        })
      ),
      false
    );
  });

  it("allows Cloudflare Tunnel via Host or Referer and blocks spoofed X-Forwarded-Host", () => {
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "hospital-demo.trycloudflare.com",
          origin: "https://hospital-demo.trycloudflare.com",
        })
      ),
      true
    );
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "hospital-demo.trycloudflare.com",
          referer: "https://hospital-demo.trycloudflare.com/?to=5",
        })
      ),
      true
    );
    // Cloudflare Tunnel with httpHostHeader=localhost:3000 + CF-Ray
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "localhost:3000",
          "x-forwarded-host": "hospital-demo.trycloudflare.com",
          "cf-ray": "8c1234567890abcd-BKK",
          origin: "https://hospital-demo.trycloudflare.com",
        })
      ),
      true
    );
    // Spoofed X-Forwarded-Host attack against production host must be rejected
    assert.equal(
      isSameOriginTranslateRequest(
        new Headers({
          host: "nav.sknhospital.go.th",
          "x-forwarded-host": "evil.example.com",
          origin: "https://evil.example.com",
        })
      ),
      false
    );
  });
});

describe("translateGuard client IP extraction", () => {
  it("ignores spoofed forwarding headers when trustProxy is disabled", () => {
    const headers = new Headers({
      "x-forwarded-for": "1.2.3.4",
      "x-real-ip": "5.6.7.8",
      "cf-connecting-ip": "9.10.11.12",
    });
    assert.equal(extractTranslateClientIp(headers, { trustProxy: false }), "local");
  });

  it("uses CF-Connecting-IP, X-Real-IP, or rightmost X-Forwarded-For when trustProxy is enabled", () => {
    assert.equal(
      extractTranslateClientIp(
        new Headers({
          "cf-connecting-ip": "203.0.113.10",
          "x-forwarded-for": "1.1.1.1, 203.0.113.10",
        }),
        { trustProxy: true }
      ),
      "203.0.113.10"
    );
    assert.equal(
      extractTranslateClientIp(
        new Headers({
          "x-forwarded-for": "198.51.100.1, 203.0.113.45",
        }),
        { trustProxy: true }
      ),
      "203.0.113.45"
    );
  });
});
