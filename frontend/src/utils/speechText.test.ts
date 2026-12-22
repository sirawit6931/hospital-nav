import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LONG_SPEECH_CHUNK_CHARS,
  MAX_SPOKEN_TEXT_LEN,
  formatSpokenNavigationText,
  formatTourSpeechByVerbosity,
  getNavigationSpeechSpeedProfile,
  pickBestSpeechVoice,
  roundSpokenDistanceMeters,
  splitSpeechTextIntoChunks,
  type SpeechVoiceLike,
} from "../lib/speechText";

describe("formatSpokenNavigationText", () => {
  it("cleans parentheses into natural pauses and strips visual building color hints", () => {
    assert.equal(
      formatSpokenNavigationText("ตึก 10 ชั้น (ตึกร่มเย็น)", "th"),
      "ตึก 10 ชั้น, ตึกร่มเย็น"
    );
    assert.equal(
      formatSpokenNavigationText(
        "เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน (อาคารสีฟ้า) (ตามทางเดินมีหลังคา)",
        "th"
      ),
      "เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน, ตามทางเดินมีหลังคา"
    );
    assert.equal(
      formatSpokenNavigationText(
        "Turn right near Heart Building (light blue building) (along covered walkway)",
        "en"
      ),
      "Turn right near Heart Building, along covered walkway"
    );
  });

  it("replaces slashes with natural pauses so TTS does not say 'ทับ'", () => {
    const out = formatSpokenNavigationText(
      "อาคารล้างไตทางช่องท้อง / เอ็กซ์เรย์",
      "th"
    );
    assert.equal(out.includes("/"), false);
    assert.equal(out, "อาคารล้างไตทางช่องท้อง, เอ็กซ์เรย์");
  });

  it("expands Thai abbreviations cleanly without corrupting compound units or other words", () => {
    assert.equal(
      formatSpokenNavigationText("อีก 26 ม. เลี้ยวขวา", "th"),
      "อีก 26 เมตร เลี้ยวขวา"
    );
    assert.equal(
      formatSpokenNavigationText("อีก 15ม. ถึง รพ.สกลนคร", "th"),
      "อีก 15 เมตร ถึง โรงพยาบาลสกลนคร"
    );
    assert.equal(
      formatSpokenNavigationText("ระยะทาง 1.5 กม. ใช้เวลา 2 ชม.", "th"),
      "ระยะทาง 1.5 กิโลเมตร ใช้เวลา 2 ชั่วโมง"
    );
    assert.equal(
      formatSpokenNavigationText("สูง 50 ซม. พื้นที่ 120 ตร.ม.", "th"),
      "สูง 50 เซนติเมตร พื้นที่ 120 ตารางเมตร"
    );
    // Must NOT corrupt words ending in "ม." that are not standalone/numeric meter units
    assert.equal(
      formatSpokenNavigationText("เส้นทางไป กทม. และ ชม.", "th"),
      "เส้นทางไป กทม. และ ชั่วโมง"
    );
  });

  it("strips stray emojis/symbols, collapses whitespace, and caps at 220 characters", () => {
    assert.equal(
      formatSpokenNavigationText("🚶‍♂️ เดินตรงไป · อาคารผู้ป่วยนอก →  ", "th"),
      "เดินตรงไป อาคารผู้ป่วยนอก"
    );

    const longInput = "เดินตรงไปตามทางเดินมีหลังคา ".repeat(20);
    const capped = formatSpokenNavigationText(longInput, "th");
    assert.ok(capped.length > 0 && capped.length <= MAX_SPOKEN_TEXT_LEN);
  });
});

describe("pickBestSpeechVoice", () => {
  const pattara: SpeechVoiceLike = {
    name: "Microsoft Pattara - Thai (Thailand)",
    lang: "th-TH",
    localService: true,
  };
  const kanya: SpeechVoiceLike = {
    name: "Kanya",
    lang: "th-TH",
    localService: true,
  };
  const kanyaEnhanced: SpeechVoiceLike = {
    name: "Kanya (Enhanced)",
    lang: "th-TH",
    localService: true,
  };
  const googleThai: SpeechVoiceLike = {
    name: "Google ภาษาไทย",
    lang: "th-TH",
    localService: false,
  };
  const premwadeeNatural: SpeechVoiceLike = {
    name: "Microsoft Premwadee Online (Natural) - Thai (Thailand)",
    lang: "th-TH",
    localService: false,
  };
  const niwatNatural: SpeechVoiceLike = {
    name: "Microsoft Niwat Online (Natural) - Thai (Thailand)",
    lang: "th-TH",
    localService: false,
  };

  it("ranks Thai voices strictly: Premwadee Natural > Google Thai > Kanya Enhanced > Kanya > Pattara", () => {
    assert.equal(
      pickBestSpeechVoice(
        [pattara, kanya, kanyaEnhanced, googleThai, niwatNatural, premwadeeNatural],
        "th"
      )?.name,
      premwadeeNatural.name
    );

    assert.equal(
      pickBestSpeechVoice([pattara, kanya, kanyaEnhanced, googleThai], "th")?.name,
      googleThai.name
    );

    assert.equal(
      pickBestSpeechVoice([pattara, kanya, kanyaEnhanced], "th")?.name,
      kanyaEnhanced.name
    );

    assert.equal(
      pickBestSpeechVoice([pattara, kanya], "th")?.name,
      kanya.name
    );
  });

  it("never picks Microsoft Pattara when any Natural/Google/Kanya/other Thai voice exists, but uses it as last fallback", () => {
    const genericThai: SpeechVoiceLike = {
      name: "Thai System Voice",
      lang: "th-TH",
      localService: true,
    };
    assert.equal(
      pickBestSpeechVoice([pattara, genericThai], "th")?.name,
      genericThai.name
    );
    assert.equal(pickBestSpeechVoice([pattara], "th")?.name, pattara.name);
  });

  it("ranks English voices cleanly: Aria Natural > Google US English > Samantha > Microsoft David", () => {
    const david: SpeechVoiceLike = {
      name: "Microsoft David - English (United States)",
      lang: "en-US",
      localService: true,
    };
    const samantha: SpeechVoiceLike = {
      name: "Samantha",
      lang: "en-US",
      localService: true,
    };
    const googleUs: SpeechVoiceLike = {
      name: "Google US English",
      lang: "en-US",
      localService: false,
    };
    const ariaNatural: SpeechVoiceLike = {
      name: "Microsoft Aria Online (Natural) - English (United States)",
      lang: "en-US",
      localService: false,
    };

    assert.equal(
      pickBestSpeechVoice([david, samantha, googleUs, ariaNatural], "en")?.name,
      ariaNatural.name
    );
    assert.equal(
      pickBestSpeechVoice([david, samantha, googleUs], "en")?.name,
      googleUs.name
    );
    assert.equal(
      pickBestSpeechVoice([david, samantha], "en")?.name,
      samantha.name
    );
  });
});

describe("getNavigationSpeechSpeedProfile", () => {
  it("returns 3-tier speed profiles and caps audioPlaybackRate at 1.50", () => {
    assert.deepEqual(getNavigationSpeechSpeedProfile(1), {
      audioPlaybackRate: 1.0,
      webSpeechRate: 0.95,
      verbosity: "full",
    });
    assert.deepEqual(getNavigationSpeechSpeedProfile(0), {
      audioPlaybackRate: 1.0,
      webSpeechRate: 0.95,
      verbosity: "full",
    });
    assert.deepEqual(getNavigationSpeechSpeedProfile(Number.NaN), {
      audioPlaybackRate: 1.0,
      webSpeechRate: 0.95,
      verbosity: "full",
    });
    assert.deepEqual(getNavigationSpeechSpeedProfile(2), {
      audioPlaybackRate: 1.3,
      webSpeechRate: 1.2,
      verbosity: "compact",
    });
    assert.deepEqual(getNavigationSpeechSpeedProfile(3), {
      audioPlaybackRate: 1.5,
      webSpeechRate: 1.35,
      verbosity: "turn_only",
    });
    assert.deepEqual(getNavigationSpeechSpeedProfile(5), {
      audioPlaybackRate: 1.5,
      webSpeechRate: 1.35,
      verbosity: "turn_only",
    });
  });
});

describe("roundSpokenDistanceMeters", () => {
  it("rounds <= 25m to nearest 5m (min 5m), > 25m to nearest 10m, and guards invalid inputs", () => {
    assert.equal(roundSpokenDistanceMeters(Number.NaN), 5);
    assert.equal(roundSpokenDistanceMeters(Number.POSITIVE_INFINITY), 5);
    assert.equal(roundSpokenDistanceMeters(Number.NEGATIVE_INFINITY), 5);
    assert.equal(roundSpokenDistanceMeters(-10), 5);
    assert.equal(roundSpokenDistanceMeters(0), 5);
    assert.equal(roundSpokenDistanceMeters(3), 5);
    assert.equal(roundSpokenDistanceMeters(7), 5);
    assert.equal(roundSpokenDistanceMeters(8), 10);
    assert.equal(roundSpokenDistanceMeters(14), 15);
    assert.equal(roundSpokenDistanceMeters(17), 15);
    assert.equal(roundSpokenDistanceMeters(18), 20);
    assert.equal(roundSpokenDistanceMeters(24), 25);
    assert.equal(roundSpokenDistanceMeters(25), 25);
    assert.equal(roundSpokenDistanceMeters(26), 30);
    assert.equal(roundSpokenDistanceMeters(34), 30);
    assert.equal(roundSpokenDistanceMeters(36), 40);
  });
});

describe("formatTourSpeechByVerbosity", () => {
  it("formats full (1x), compact (2x), and turn_only (3x) Thai announcements cleanly", () => {
    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "pre_turn",
        verbosity: "full",
        lang: "th",
        direction: "right",
        distanceM: 14,
        instruction: "เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน",
      }),
      "อีก 15 เมตร เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "pre_turn",
        verbosity: "compact",
        lang: "th",
        direction: "right",
        distanceM: 14,
        instruction: "เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน",
      }),
      "อีก 15 เมตร เลี้ยวขวา"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "pre_turn",
        verbosity: "turn_only",
        lang: "th",
        direction: "right",
        distanceM: 14,
        instruction: "เลี้ยวขวา ใกล้อาคารหัวใจเพื่อแผ่นดิน",
      }),
      null
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "turn_now",
        verbosity: "turn_only",
        lang: "th",
        direction: "right",
      }),
      "เลี้ยวขวา"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "turn_now",
        verbosity: "turn_only",
        lang: "th",
        direction: "left",
      }),
      "เลี้ยวซ้าย"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "turn_now",
        verbosity: "turn_only",
        lang: "th",
        direction: "straight",
      }),
      "ตรงไป"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "arrive",
        verbosity: "turn_only",
        lang: "th",
        targetName: "อาคารผู้ป่วยนอก",
      }),
      "ถึงปลายทางแล้ว"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "arrive",
        verbosity: "full",
        lang: "th",
        targetName: "อาคารผู้ป่วยนอก",
      }),
      "ถึงจุดหมายแล้ว อาคารผู้ป่วยนอก"
    );
  });

  it("formats compact and turn_only English announcements cleanly", () => {
    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "pre_turn",
        verbosity: "compact",
        lang: "en",
        direction: "left",
        distanceM: 18,
        instruction: "Turn left near OPD Building",
      }),
      "In 20 meters, turn left"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "pre_turn",
        verbosity: "turn_only",
        lang: "en",
        direction: "left",
        distanceM: 18,
      }),
      null
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "turn_now",
        verbosity: "turn_only",
        lang: "en",
        direction: "right",
      }),
      "Turn right"
    );

    assert.equal(
      formatTourSpeechByVerbosity({
        kind: "arrive",
        verbosity: "turn_only",
        lang: "en",
        targetName: "OPD Building",
      }),
      "Arrived"
    );
  });
});

describe("splitSpeechTextIntoChunks", () => {
  const THAI_COMBINING_START_RE = /^[\u0E31\u0E33\u0E34-\u0E3A\u0E47-\u0E4E]/;
  const THAI_LEADING_VOWEL_END_RE = /[\u0E40-\u0E44]$/;

  it("splits multi-line Thai indoor_guide (> 400 chars) into chunks <= 185 chars with zero content loss and intact Thai clusters", () => {
    const longThaiGuide = [
      "ชั้น 1: โถงต้อนรับและจุดประชาสัมพันธ์ รพ.สกลนคร พร้อมจุดลงทะเบียนผู้ป่วยใหม่และห้องจ่ายยาด้านขวามือระยะ 15 ม.",
      "ชั้น 2: คลินิกโรคผิวหนัง คลินิกอายุรกรรมทั่วไป และห้องตรวจคลื่นไฟฟ้าหัวใจ กรุณากดบัตรคิวหน้าห้องตรวจก่อนเข้ารับบริการ",
      "ชั้น 3: คลินิกศัลยกรรม คลินิกกระดูกและข้อ พร้อมทางลาดสำหรับรถเข็นและลิฟต์โดยสารฝั่งทิศตะวันออก",
      "ชั้น 4: ห้องตรวจตา หู คอ จมูก และศูนย์ทันตกรรม เปิดให้บริการเวลา 08.00 น. ถึง 16.00 น. ใช้เวลารอคิวเฉลี่ย 1 ชม.",
      "หากต้องการความช่วยเหลือเพิ่มเติม กรุณาติดต่อเจ้าหน้าที่สวมเสื้อสีเขียวบริเวณหน้าลิฟต์ทุกชั้น",
    ].join("\n");

    assert.ok(longThaiGuide.length > 400);

    const chunks = splitSpeechTextIntoChunks(
      longThaiGuide,
      DEFAULT_LONG_SPEECH_CHUNK_CHARS,
      "th"
    );

    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(
        chunk.length > 0 && chunk.length <= DEFAULT_LONG_SPEECH_CHUNK_CHARS,
        `Chunk exceeded limit (${chunk.length}): ${chunk}`
      );
      assert.equal(
        THAI_COMBINING_START_RE.test(chunk),
        false,
        `Chunk starts with Thai combining mark: ${chunk}`
      );
      assert.equal(
        THAI_LEADING_VOWEL_END_RE.test(chunk),
        false,
        `Chunk ends with stranded Thai leading vowel: ${chunk}`
      );
    }

    const joined = chunks.join(" ");
    assert.ok(joined.includes("โรงพยาบาลสกลนคร"));
    assert.ok(joined.includes("15 เมตร"));
    assert.ok(joined.includes("คลินิกโรคผิวหนัง"));
    assert.ok(joined.includes("คลินิกศัลยกรรม"));
    assert.ok(joined.includes("ศูนย์ทันตกรรม"));
    assert.ok(joined.includes("1 ชั่วโมง"));
    assert.ok(joined.includes("เจ้าหน้าที่สวมเสื้อสีเขียวบริเวณหน้าลิฟต์ทุกชั้น"));
  });

  it("handles space-free Thai strings and oversized contiguous tokens safely without infinite loops or broken Thai marks", () => {
    const continuousThai =
      "กรุณาขึ้นลิฟต์โดยสารฝั่งด้านหน้าอาคารไปยังชั้นที่สองแล้วเลี้ยวซ้ายเดินตรงไปตามโถงทางเดินจะพบป้ายคลินิกโรคผิวหนังและจุดคัดกรองผู้ป่วยนอก".repeat(
        3
      );
    assert.ok(continuousThai.length > 350);

    const thaiChunks = splitSpeechTextIntoChunks(continuousThai, 120, "th");
    assert.ok(thaiChunks.length >= 3);
    for (const chunk of thaiChunks) {
      assert.ok(chunk.length > 0 && chunk.length <= 120);
      assert.equal(THAI_COMBINING_START_RE.test(chunk), false);
      assert.equal(THAI_LEADING_VOWEL_END_RE.test(chunk), false);
    }
    assert.equal(thaiChunks.join(""), continuousThai);

    // Oversized single continuous Latin token (> safeMax) must terminate cleanly and obey safeMax
    const oversizedToken = "A".repeat(260);
    const tokenChunks = splitSpeechTextIntoChunks(oversizedToken, 100, "en");
    assert.equal(tokenChunks.length, 3);
    for (const chunk of tokenChunks) {
      assert.ok(chunk.length > 0 && chunk.length <= 100);
    }
    assert.equal(tokenChunks.join(""), oversizedToken);
  });

  it("returns [] for empty, whitespace-only, or non-speakable input", () => {
    assert.deepEqual(splitSpeechTextIntoChunks("", 185, "th"), []);
    assert.deepEqual(splitSpeechTextIntoChunks("   \n\t  ", 185, "th"), []);
    assert.deepEqual(splitSpeechTextIntoChunks("• · →", 185, "th"), []);
  });

  it("splits long multi-line English guides cleanly <= 185 chars", () => {
    const englishGuide = [
      "Floor 1: Main lobby, registration counter, pharmacy pickup, and cashier desk are located near the east entrance.",
      "Floor 2: Dermatology clinic, general internal medicine, and ECG room. Please check in at the kiosk before waiting.",
      "Floor 3: Orthopedics and surgery clinics with wheelchair ramps and elevator access on both wings.",
    ].join("\n");

    const chunks = splitSpeechTextIntoChunks(englishGuide, 185, "en");
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) {
      assert.ok(chunk.length > 0 && chunk.length <= 185);
    }
    const joined = chunks.join(" ");
    assert.ok(joined.includes("Dermatology clinic"));
    assert.ok(joined.includes("wheelchair ramps"));
  });
});
