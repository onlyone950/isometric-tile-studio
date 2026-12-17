import { MapTile, TileBlendConfig, tileCoordKey } from '../types/map';
import { getTileRect, loadImageElement, TileMetrics, TileRect } from './tileGeometry';

export interface ColorMatchDelta {
  lumaShift: number;
  lumaGain: number;
  aShift: number;
  bShift: number;
  sampledPixels: number;
}

export interface ColorHarmonizeResult {
  imageDataUrl: string;
  applied: boolean;
  delta?: ColorMatchDelta;
}

function getIntersectionRect(a: TileRect, b: TileRect): TileRect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function srgbByteToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(v: number): number {
  const clamped = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/**
 * Fast sRGB (0..255) -> OKLab (L in 0..1, a/b around -0.4..0.4)
 */
function rgbToOklab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgbByteToLinear(r8);
  const g = srgbByteToLinear(g8);
  const b = srgbByteToLinear(b8);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgbByte(r), linearToSrgbByte(g), linearToSrgbByte(bLin)];
}

/**
 * Harmonizes a newly generated tile's luminance & color temperature against already-existing
 * neighbor pixels strictly within their overlap bands using OKLab statistics.
 * Never mutates any existing neighbor or locked center tile.
 */
export async function harmonizeTileWithNeighbors(
  rawTileDataUrl: string,
  targetCol: number,
  targetRow: number,
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  blendConfig: TileBlendConfig
): Promise<ColorHarmonizeResult> {
  if (
    !blendConfig.colorMatchEnabled ||
    (blendConfig.luminanceStrength <= 0.001 && blendConfig.chromaStrength <= 0.001)
  ) {
    return { imageDataUrl: rawTileDataUrl, applied: false };
  }

  const targetKey = tileCoordKey(targetCol, targetRow);
  const targetRect = getTileRect(targetCol, targetRow, metrics);

  // Collect all generated neighbors intersecting this tile (prioritize inner/locked tiles)
  const overlappingNeighbors: Array<{ tile: MapTile; rect: TileRect; inter: TileRect }> = [];
  for (const tile of Object.values(tiles)) {
    if (tile.key === targetKey || tile.status !== 'generated' || !tile.imageDataUrl) continue;
    const neighborRect = getTileRect(tile.col, tile.row, metrics);
    const inter = getIntersectionRect(targetRect, neighborRect);
    if (!inter) continue;
    overlappingNeighbors.push({ tile, rect: neighborRect, inter });
  }

  if (overlappingNeighbors.length === 0) {
    return { imageDataUrl: rawTileDataUrl, applied: false };
  }

  const newImg = await loadImageElement(rawTileDataUrl);
  const tileW = newImg.naturalWidth;
  const tileH = newImg.naturalHeight;
  if (tileW < 8 || tileH < 8) {
    return { imageDataUrl: rawTileDataUrl, applied: false };
  }

  const canvas = document.createElement('canvas');
  canvas.width = tileW;
  canvas.height = tileH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { imageDataUrl: rawTileDataUrl, applied: false };
  ctx.drawImage(newImg, 0, 0, tileW, tileH);
  const newImgData = ctx.getImageData(0, 0, tileW, tileH);
  const newPixels = newImgData.data;

  // Running sums in OKLab across all overlap bands
  let count = 0;
  let sumRefL = 0;
  let sumRefL2 = 0;
  let sumRefA = 0;
  let sumRefB = 0;

  let sumSrcL = 0;
  let sumSrcL2 = 0;
  let sumSrcA = 0;
  let sumSrcB = 0;

  const scaleX = tileW / targetRect.width;
  const scaleY = tileH / targetRect.height;

  for (const { tile, rect: neighborRect, inter } of overlappingNeighbors) {
    let neighborImg: HTMLImageElement;
    try {
      neighborImg = await loadImageElement(tile.imageDataUrl);
    } catch {
      continue;
    }

    const sampleW = Math.max(4, Math.min(256, Math.round(inter.width * scaleX)));
    const sampleH = Math.max(4, Math.min(256, Math.round(inter.height * scaleY)));

    const refCanvas = document.createElement('canvas');
    refCanvas.width = sampleW;
    refCanvas.height = sampleH;
    const refCtx = refCanvas.getContext('2d', { willReadFrequently: true });

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = sampleW;
    srcCanvas.height = sampleH;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!refCtx || !srcCtx) continue;

    const nScaleX = neighborImg.naturalWidth / neighborRect.width;
    const nScaleY = neighborImg.naturalHeight / neighborRect.height;
    refCtx.drawImage(
      neighborImg,
      (inter.x - neighborRect.x) * nScaleX,
      (inter.y - neighborRect.y) * nScaleY,
      inter.width * nScaleX,
      inter.height * nScaleY,
      0,
      0,
      sampleW,
      sampleH
    );

    srcCtx.drawImage(
      newImg,
      (inter.x - targetRect.x) * scaleX,
      (inter.y - targetRect.y) * scaleY,
      inter.width * scaleX,
      inter.height * scaleY,
      0,
      0,
      sampleW,
      sampleH
    );

    const refData = refCtx.getImageData(0, 0, sampleW, sampleH).data;
    const srcData = srcCtx.getImageData(0, 0, sampleW, sampleH).data;

    // Stride sampling for fast execution (<15ms even on 4K tiles)
    const stride = Math.max(1, Math.floor((sampleW * sampleH) / 6000));
    const totalPx = sampleW * sampleH;
    for (let p = 0; p < totalPx; p += stride) {
      const idx = p * 4;
      if (refData[idx + 3] < 200 || srcData[idx + 3] < 200) continue;

      // Reject crushed near-black or blown-out near-white outliers
      const refMax = Math.max(refData[idx], refData[idx + 1], refData[idx + 2]);
      const refMin = Math.min(refData[idx], refData[idx + 1], refData[idx + 2]);
      const srcMax = Math.max(srcData[idx], srcData[idx + 1], srcData[idx + 2]);
      const srcMin = Math.min(srcData[idx], srcData[idx + 1], srcData[idx + 2]);
      if (refMax < 12 || refMin > 245 || srcMax < 12 || srcMin > 245) continue;

      const [rL, rA, rB] = rgbToOklab(refData[idx], refData[idx + 1], refData[idx + 2]);
      const [sL, sA, sB] = rgbToOklab(srcData[idx], srcData[idx + 1], srcData[idx + 2]);

      sumRefL += rL;
      sumRefL2 += rL * rL;
      sumRefA += rA;
      sumRefB += rB;

      sumSrcL += sL;
      sumSrcL2 += sL * sL;
      sumSrcA += sA;
      sumSrcB += sB;
      count++;
    }
  }

  if (count < 40) {
    return { imageDataUrl: rawTileDataUrl, applied: false };
  }

  const meanRefL = sumRefL / count;
  const meanSrcL = sumSrcL / count;
  const stdRefL = Math.sqrt(Math.max(1e-6, sumRefL2 / count - meanRefL * meanRefL));
  const stdSrcL = Math.sqrt(Math.max(1e-6, sumSrcL2 / count - meanSrcL * meanSrcL));

  const meanRefA = sumRefA / count;
  const meanSrcA = sumSrcA / count;
  const meanRefB = sumRefB / count;
  const meanSrcB = sumSrcB / count;

  const minGain = Math.max(0.5, Math.min(1, blendConfig.clampGainMin || 0.78));
  const maxGain = Math.max(1, Math.min(2, blendConfig.clampGainMax || 1.28));
  const rawGainL = stdRefL / Math.max(0.025, stdSrcL);
  const clampedGainL = Math.max(minGain, Math.min(maxGain, rawGainL));

  const sLuma = Math.max(0, Math.min(1, blendConfig.luminanceStrength));
  const sChroma = Math.max(0, Math.min(1, blendConfig.chromaStrength));

  // Clamp chroma shifts so extreme content differences cannot introduce unnatural tinting
  const dA = Math.max(-0.08, Math.min(0.08, meanRefA - meanSrcA)) * sChroma;
  const dB = Math.max(-0.08, Math.min(0.08, meanRefB - meanSrcB)) * sChroma;
  const effGainL = 1 + (clampedGainL - 1) * sLuma;
  const effShiftL = (meanRefL - meanSrcL) * sLuma;

  // Skip negligible adjustments (<0.5% delta) to avoid unnecessary re-encoding
  if (
    Math.abs(effShiftL) < 0.004 &&
    Math.abs(effGainL - 1) < 0.01 &&
    Math.abs(dA) < 0.002 &&
    Math.abs(dB) < 0.002
  ) {
    return {
      imageDataUrl: rawTileDataUrl,
      applied: false,
      delta: {
        lumaShift: Number(effShiftL.toFixed(4)),
        lumaGain: Number(effGainL.toFixed(3)),
        aShift: Number(dA.toFixed(4)),
        bShift: Number(dB.toFixed(4)),
        sampledPixels: count,
      },
    };
  }

  for (let i = 0; i < newPixels.length; i += 4) {
    if (newPixels[i + 3] === 0) continue;
    const [L, a, b] = rgbToOklab(newPixels[i], newPixels[i + 1], newPixels[i + 2]);

    // Roll off shift smoothly near pure black / pure white to protect shadows & highlights
    const highlightGuard = Math.min(1, (1 - L) / 0.12);
    const shadowGuard = Math.min(1, L / 0.08);
    const chromaGuard = highlightGuard * shadowGuard;

    const targetL = meanSrcL + effShiftL + (L - meanSrcL) * effGainL;
    const nextL = Math.max(0, Math.min(1, targetL));
    const nextA = a + dA * chromaGuard;
    const nextB = b + dB * chromaGuard;

    const [r, g, bOut] = oklabToRgb(nextL, nextA, nextB);
    newPixels[i] = r;
    newPixels[i + 1] = g;
    newPixels[i + 2] = bOut;
  }

  ctx.putImageData(newImgData, 0, 0);

  return {
    imageDataUrl: canvas.toDataURL('image/png'),
    applied: true,
    delta: {
      lumaShift: Number(effShiftL.toFixed(4)),
      lumaGain: Number(effGainL.toFixed(3)),
      aShift: Number(dA.toFixed(4)),
      bShift: Number(dB.toFixed(4)),
      sampledPixels: count,
    },
  };
}
