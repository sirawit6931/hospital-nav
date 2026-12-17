import QRCode from "qrcode";

export interface StyledQrOptions {
  /** Total pixel width/height of the rendered QR image (including quiet zone). */
  size?: number;
  /** Quiet zone thickness in QR modules (ISO minimum is 4). */
  quietZoneModules?: number;
  /** Center logo image URL. */
  logoUrl?: string;
}

export interface QrPosterOptions {
  url: string;
  nodeName: string;
  logoUrl?: string;
  /** Output scale relative to the 360px logical card width (default: 3 => 1080px wide). */
  scale?: number;
}

const SLATE_DARK = "#0F172A";
const TEAL_PRIMARY = "#0F766E";
const TEAL_DEEP = "#115E59";
const TEAL_SOFT_BG = "#F0FDFA";
const TEAL_BORDER = "#CCFBF1";
const TEAL_ACCENT = "#14B8A6";
const WHITE = "#FFFFFF";
const SLATE_200 = "#E2E8F0";
const SLATE_600 = "#475569";

interface CroppedLogo {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

let cachedLogoPromise: Promise<CroppedLogo | null> | null = null;
let cachedLogoUrl: string | null = null;

/**
 * Loads the hospital logo image and trims surrounding transparent pixels
 * so the visible artwork can be optically centered with balanced padding on all 4 sides.
 */
function loadCroppedLogo(logoUrl: string): Promise<CroppedLogo | null> {
  if (cachedLogoPromise && cachedLogoUrl === logoUrl) {
    return cachedLogoPromise;
  }
  cachedLogoUrl = logoUrl;
  cachedLogoPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const temp = document.createElement("canvas");
        temp.width = w;
        temp.height = h;
        const tctx = temp.getContext("2d", { willReadFrequently: true });
        if (!tctx) {
          resolve(null);
          return;
        }
        tctx.drawImage(img, 0, 0, w, h);

        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;
        let found = false;

        try {
          const data = tctx.getImageData(0, 0, w, h).data;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const alpha = data[(y * w + x) * 4 + 3];
              if (alpha > 16) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
                found = true;
              }
            }
          }
        } catch {
          // Fallback to full bounds if canvas readback is restricted
          found = false;
        }

        if (!found || maxX <= minX || maxY <= minY) {
          resolve({ canvas: temp, width: w, height: h });
          return;
        }

        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;
        const cropped = document.createElement("canvas");
        cropped.width = cropW;
        cropped.height = cropH;
        const cctx = cropped.getContext("2d");
        if (!cctx) {
          resolve({ canvas: temp, width: w, height: h });
          return;
        }
        cctx.drawImage(temp, minX, minY, cropW, cropH, 0, 0, cropW, cropH);
        resolve({ canvas: cropped, width: cropW, height: cropH });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = logoUrl;
  });

  return cachedLogoPromise;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function isInsideFinderPattern(row: number, col: number, count: number): boolean {
  const inTopLeft = row < 7 && col < 7;
  const inTopRight = row < 7 && col >= count - 7;
  const inBottomLeft = row >= count - 7 && col < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

function drawFinderPattern(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  moduleSize: number
) {
  const outerSize = moduleSize * 7;
  const middleOffset = moduleSize;
  const middleSize = moduleSize * 5;
  const innerOffset = moduleSize * 2;
  const innerSize = moduleSize * 3;

  // Outer 7x7 sharp square (dark slate)
  ctx.fillStyle = SLATE_DARK;
  ctx.fillRect(originX, originY, outerSize, outerSize);

  // Middle 5x5 white square
  ctx.fillStyle = WHITE;
  ctx.fillRect(
    originX + middleOffset,
    originY + middleOffset,
    middleSize,
    middleSize
  );

  // Inner 3x3 sharp square (dark slate)
  ctx.fillStyle = SLATE_DARK;
  ctx.fillRect(
    originX + innerOffset,
    originY + innerOffset,
    innerSize,
    innerSize
  );
}

/**
 * Draws a high-scannability hospital QR matrix onto a canvas context:
 * - Error Correction Level H
 * - >= 4-module pure white quiet zone
 * - Classic sharp, full-bleed solid square data modules in #0F172A on #FFFFFF
 * - Sharp 90-degree square finder patterns in #0F172A
 * - Grid-aligned squircle center logo badge capped at ~19% of QR matrix width
 */
export async function drawStyledQrOnContext(
  ctx: CanvasRenderingContext2D,
  url: string,
  rectX: number,
  rectY: number,
  rectSize: number,
  options: Omit<StyledQrOptions, "size"> = {}
): Promise<void> {
  const quietZoneModules = Math.max(4, options.quietZoneModules ?? 4);
  const logoUrl = options.logoUrl ?? "/sakon-hospital-logo.png";

  const qr = QRCode.create(url, { errorCorrectionLevel: "H" });
  const moduleCount = qr.modules.size;
  const totalModules = moduleCount + quietZoneModules * 2;
  const moduleSize = rectSize / totalModules;
  const matrixOriginX = rectX + quietZoneModules * moduleSize;
  const matrixOriginY = rectY + quietZoneModules * moduleSize;
  const matrixSize = moduleCount * moduleSize;

  // Pure white background (includes 4-module quiet zone)
  ctx.save();
  ctx.fillStyle = WHITE;
  ctx.fillRect(rectX, rectY, rectSize, rectSize);

  // Center squircle badge dimensions (strictly capped at ~19% of matrix width)
  const badgeSize = matrixSize * 0.19;
  const badgeX = matrixOriginX + (matrixSize - badgeSize) / 2;
  const badgeY = matrixOriginY + (matrixSize - badgeSize) / 2;

  // Slightly expand clear zone by ~0.32 modules so no partial data pixels clip behind the squircle
  const clearPad = moduleSize * 0.32;
  const clearMinX = badgeX - clearPad;
  const clearMaxX = badgeX + badgeSize + clearPad;
  const clearMinY = badgeY - clearPad;
  const clearMaxY = badgeY + badgeSize + clearPad;

  // Draw classic sharp, full-bleed solid square data modules (no gaps, 0 radius)
  ctx.fillStyle = SLATE_DARK;
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (isInsideFinderPattern(row, col, moduleCount)) continue;
      if (!qr.modules.get(row, col)) continue;

      const x = matrixOriginX + col * moduleSize;
      const y = matrixOriginY + row * moduleSize;

      // Skip modules overlapping the center badge footprint for clean alignment
      if (
        x + moduleSize > clearMinX &&
        x < clearMaxX &&
        y + moduleSize > clearMinY &&
        y < clearMaxY
      ) {
        continue;
      }

      // Tiny subpixel overlap prevents hairline seams between adjacent dark modules
      ctx.fillRect(x, y, moduleSize + 0.05, moduleSize + 0.05);
    }
  }

  // Draw 3 sharp 90-degree square finder patterns
  drawFinderPattern(ctx, matrixOriginX, matrixOriginY, moduleSize);
  drawFinderPattern(
    ctx,
    matrixOriginX + (moduleCount - 7) * moduleSize,
    matrixOriginY,
    moduleSize
  );
  drawFinderPattern(
    ctx,
    matrixOriginX,
    matrixOriginY + (moduleCount - 7) * moduleSize,
    moduleSize
  );

  // Draw center squircle badge with clean white padding & crisp soft-teal border
  const badgeRadius = badgeSize * 0.24;
  drawRoundedRectPath(ctx, badgeX, badgeY, badgeSize, badgeSize, badgeRadius);
  ctx.fillStyle = WHITE;
  ctx.fill();

  const borderWidth = Math.max(1.5, rectSize * 0.0028);
  drawRoundedRectPath(
    ctx,
    badgeX + borderWidth / 2,
    badgeY + borderWidth / 2,
    badgeSize - borderWidth,
    badgeSize - borderWidth,
    Math.max(2, badgeRadius - borderWidth / 2)
  );
  ctx.strokeStyle = TEAL_BORDER;
  ctx.lineWidth = borderWidth;
  ctx.stroke();

  // Draw optically centered hospital logo inside the squircle badge
  const croppedLogo = await loadCroppedLogo(logoUrl);
  if (croppedLogo) {
    const innerPad = badgeSize * 0.16;
    const availW = badgeSize - innerPad * 2;
    const availH = badgeSize - innerPad * 2;
    const fitScale = Math.min(availW / croppedLogo.width, availH / croppedLogo.height);
    const drawW = croppedLogo.width * fitScale;
    const drawH = croppedLogo.height * fitScale;
    const drawX = badgeX + (badgeSize - drawW) / 2;
    const drawY = badgeY + (badgeSize - drawH) / 2;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(croppedLogo.canvas, drawX, drawY, drawW, drawH);
  }

  ctx.restore();
}

/**
 * Generates a high-resolution standalone styled QR Code data URL for the live preview card.
 */
export async function renderStyledQrDataUrl(
  url: string,
  options: StyledQrOptions = {}
): Promise<string> {
  const size = options.size ?? 720;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  await drawStyledQrOnContext(ctx, url, 0, 0, size, options);
  return canvas.toDataURL("image/png");
}

/**
 * Wraps Thai/Latin text cleanly using Intl.Segmenter word boundaries so long
 * hospital building names never clip or overflow the signage card.
 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [""];

  const segments: string[] = [];
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("th", { granularity: "word" });
    for (const part of segmenter.segment(cleaned)) {
      segments.push(part.segment);
    }
  } else {
    segments.push(...Array.from(cleaned));
  }

  const lines: string[] = [];
  let current = "";

  for (const seg of segments) {
    const candidate = current ? current + seg : seg.trimStart();
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (current) {
      lines.push(current.trimEnd());
      current = seg.trimStart();
      // Handle rare single segment wider than maxWidth
      if (ctx.measureText(current).width > maxWidth) {
        let partial = "";
        for (const ch of Array.from(current)) {
          if (ctx.measureText(partial + ch).width <= maxWidth || !partial) {
            partial += ch;
          } else {
            lines.push(partial);
            partial = ch;
          }
        }
        current = partial;
      }
    } else {
      current = seg.trimStart();
    }
  }
  if (current) lines.push(current.trimEnd());

  return lines.length > 0 ? lines : [cleaned];
}

/**
 * Draws the Lucide ScanLine icon onto Canvas2D to match the live React preview card.
 */
function drawScanLineIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
) {
  const s = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Top-left corner
  ctx.beginPath();
  ctx.moveTo(3, 7);
  ctx.lineTo(3, 5);
  ctx.arcTo(3, 3, 5, 3, 2);
  ctx.lineTo(7, 3);
  ctx.stroke();

  // Top-right corner
  ctx.beginPath();
  ctx.moveTo(17, 3);
  ctx.lineTo(19, 3);
  ctx.arcTo(21, 3, 21, 5, 2);
  ctx.lineTo(21, 7);
  ctx.stroke();

  // Bottom-right corner
  ctx.beginPath();
  ctx.moveTo(21, 17);
  ctx.lineTo(21, 19);
  ctx.arcTo(21, 21, 19, 21, 2);
  ctx.lineTo(17, 21);
  ctx.stroke();

  // Bottom-left corner
  ctx.beginPath();
  ctx.moveTo(7, 21);
  ctx.lineTo(5, 21);
  ctx.arcTo(3, 21, 3, 19, 2);
  ctx.lineTo(3, 17);
  ctx.stroke();

  // Center scan line
  ctx.beginPath();
  ctx.moveTo(7, 12);
  ctx.lineTo(17, 12);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws subtle teal corner scan-guide brackets around the QR frame.
 */
function drawCornerScanGuides(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  armLen: number,
  cornerRadius: number,
  strokeWidth: number
) {
  ctx.save();
  ctx.strokeStyle = TEAL_ACCENT;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Top-left
  ctx.beginPath();
  ctx.moveTo(x, y + armLen);
  ctx.lineTo(x, y + cornerRadius);
  ctx.arcTo(x, y, x + cornerRadius, y, cornerRadius);
  ctx.lineTo(x + armLen, y);
  ctx.stroke();

  // Top-right
  ctx.beginPath();
  ctx.moveTo(x + size - armLen, y);
  ctx.lineTo(x + size - cornerRadius, y);
  ctx.arcTo(x + size, y, x + size, y + cornerRadius, cornerRadius);
  ctx.lineTo(x + size, y + armLen);
  ctx.stroke();

  // Bottom-right
  ctx.beginPath();
  ctx.moveTo(x + size, y + size - armLen);
  ctx.lineTo(x + size, y + size - cornerRadius);
  ctx.arcTo(x + size, y + size, x + size - cornerRadius, y + size, cornerRadius);
  ctx.lineTo(x + size - armLen, y + size);
  ctx.stroke();

  // Bottom-left
  ctx.beginPath();
  ctx.moveTo(x + armLen, y + size);
  ctx.lineTo(x + cornerRadius, y + size);
  ctx.arcTo(x, y + size, x, y + size - cornerRadius, cornerRadius);
  ctx.lineTo(x, y + size - armLen);
  ctx.stroke();

  ctx.restore();
}

function getResolvedFontFamilies(): { heading: string; body: string } {
  if (typeof window === "undefined") {
    return {
      heading: "'Prompt', 'Sarabun', sans-serif",
      body: "'Sarabun', sans-serif",
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const promptFont = styles.getPropertyValue("--font-prompt").trim();
  const sarabunFont = styles.getPropertyValue("--font-sarabun").trim();
  return {
    heading: promptFont
      ? `${promptFont}, 'Prompt', 'Sarabun', sans-serif`
      : "'Prompt', 'Sarabun', sans-serif",
    body: sarabunFont
      ? `${sarabunFont}, 'Sarabun', sans-serif`
      : "'Sarabun', sans-serif",
  };
}

/**
 * Renders the complete printable hospital wayfinding signage card as a crisp,
 * high-resolution PNG (default 3x = 1080px wide) matching the live preview card.
 * Intentionally omits raw URLs so the printed sign remains clean and scannable.
 */
export async function renderQrSignagePosterDataUrl(
  options: QrPosterOptions
): Promise<string> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const scale = options.scale ?? 3;
  const logicalWidth = 360;
  const padX = 24;
  const headerHeight = 68;
  const fonts = getResolvedFontFamilies();

  // Measure wrapped title lines first to determine exact dynamic poster height
  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) return "";

  const titleFontSize = 18;
  const titleLineHeight = 25;
  mctx.font = `600 ${titleFontSize}px ${fonts.heading}`;
  const titleLines = wrapTextLines(
    mctx,
    options.nodeName || "จุดเริ่มต้นนำทาง",
    logicalWidth - padX * 2
  );

  // Compute logical vertical layout (matching the React preview card)
  const pillTop = headerHeight + 22;
  const pillHeight = 24;
  const titleTop = pillTop + pillHeight + 12;
  const titleBlockHeight = titleLines.length * titleLineHeight;
  const qrFrameTop = titleTop + titleBlockHeight + 18;
  const qrFrameSize = 248;
  const qrFramePadding = 10;
  const footerTop = qrFrameTop + qrFrameSize + 18;
  const footerHeight = 46;
  const logicalHeight = footerTop + footerHeight;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(logicalWidth * scale);
  canvas.height = Math.round(logicalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.scale(scale, scale);

  // Outer card background with rounded corners (24px = rounded-3xl)
  const cardRadius = 24;
  ctx.save();
  drawRoundedRectPath(ctx, 0.5, 0.5, logicalWidth - 1, logicalHeight - 1, cardRadius);
  ctx.fillStyle = WHITE;
  ctx.fill();
  ctx.clip();

  // 1. Top Brand Header (clean hospital teal gradient)
  const headerGrad = ctx.createLinearGradient(0, 0, logicalWidth, headerHeight);
  headerGrad.addColorStop(0, TEAL_PRIMARY);
  headerGrad.addColorStop(1, TEAL_DEEP);
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, logicalWidth, headerHeight);

  // Subtle decorative highlight strip at top
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fillRect(0, 0, logicalWidth, 3);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = WHITE;
  ctx.font = `600 16px ${fonts.heading}`;
  ctx.fillText("โรงพยาบาลสกลนคร", logicalWidth / 2, 26);

  ctx.fillStyle = "rgba(240, 253, 250, 0.92)";
  ctx.font = `500 11.5px ${fonts.body}`;
  ctx.fillText("ระบบนำทางแผนที่ 3 มิติ", logicalWidth / 2, 47);

  // 2. Starting Point Pill Badge
  const pillText = "จุดเริ่มต้น";
  ctx.font = `600 11px ${fonts.heading}`;
  const pillTextWidth = ctx.measureText(pillText).width;
  const pillWidth = pillTextWidth + 24;
  const pillX = (logicalWidth - pillWidth) / 2;

  drawRoundedRectPath(ctx, pillX, pillTop, pillWidth, pillHeight, pillHeight / 2);
  ctx.fillStyle = TEAL_SOFT_BG;
  ctx.fill();
  ctx.strokeStyle = TEAL_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = TEAL_PRIMARY;
  ctx.fillText(pillText, logicalWidth / 2, pillTop + pillHeight / 2 + 0.5);

  // 3. Starting Point Title (wrapped cleanly)
  ctx.fillStyle = SLATE_DARK;
  ctx.font = `600 ${titleFontSize}px ${fonts.heading}`;
  ctx.textBaseline = "top";
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, logicalWidth / 2, titleTop + idx * titleLineHeight);
  });

  // 4. QR Frame with subtle border & teal corner scan-guide accents
  const qrFrameX = (logicalWidth - qrFrameSize) / 2;
  drawRoundedRectPath(ctx, qrFrameX, qrFrameTop, qrFrameSize, qrFrameSize, 20);
  ctx.fillStyle = WHITE;
  ctx.fill();
  ctx.strokeStyle = SLATE_200;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Draw the exact same styled QR code inside the frame
  const qrSize = qrFrameSize - qrFramePadding * 2;
  await drawStyledQrOnContext(
    ctx,
    options.url,
    qrFrameX + qrFramePadding,
    qrFrameTop + qrFramePadding,
    qrSize,
    {
      quietZoneModules: 4,
      logoUrl: options.logoUrl,
    }
  );

  // Subtle teal corner scan-guide accents
  drawCornerScanGuides(
    ctx,
    qrFrameX + 5,
    qrFrameTop + 5,
    qrFrameSize - 10,
    18,
    15,
    2.5
  );

  // 5. Bottom Scan Guide footer bar
  ctx.fillStyle = "#F8FAFC";
  ctx.fillRect(0, footerTop, logicalWidth, footerHeight);
  ctx.fillStyle = "#F1F5F9";
  ctx.fillRect(0, footerTop, logicalWidth, 1);

  const guideText = "ใช้กล้องมือถือสแกนเพื่อเริ่มนำทาง";
  ctx.font = `500 12.5px ${fonts.body}`;
  const guideTextWidth = ctx.measureText(guideText).width;
  const iconSize = 15;
  const gap = 7;
  const totalGuideWidth = iconSize + gap + guideTextWidth;
  const guideStartX = (logicalWidth - totalGuideWidth) / 2;
  const guideCenterY = footerTop + footerHeight / 2;

  drawScanLineIcon(
    ctx,
    guideStartX,
    guideCenterY - iconSize / 2,
    iconSize,
    TEAL_PRIMARY
  );

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = SLATE_600;
  ctx.fillText(guideText, guideStartX + iconSize + gap, guideCenterY + 0.5);

  ctx.restore();

  // Outer crisp border around the rounded signage card
  drawRoundedRectPath(ctx, 0.5, 0.5, logicalWidth - 1, logicalHeight - 1, cardRadius);
  ctx.strokeStyle = SLATE_200;
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas.toDataURL("image/png");
}
