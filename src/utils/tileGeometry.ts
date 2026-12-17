import {
  AlignmentStep,
  ComfyPadContextPayload,
  ContinuityGuideLine,
  DEFAULT_INFERENCE_SIZE_CONFIG,
  DEFAULT_TILE_BLEND_CONFIG,
  ExpansionSlot,
  FeatherCurveMode,
  GUIDE_KIND_META,
  InferenceSizeConfig,
  InpaintPatch,
  MapTile,
  NeighborAnchor,
  OverlapCompositeResult,
  Point,
  StyleAnchorConfig,
  SubdivisionMode,
  TileBlendConfig,
  TileDirection,
  tileCoordKey,
} from '../types/map';

export interface TileMetrics {
  subdivisionMode: SubdivisionMode;
  centerWidth: number;
  centerHeight: number;
  tileWidth: number; // Standard expandable tile width (full in 4/8, half-subdivided in 12)
  tileHeight: number;
  overlapPxX: number;
  overlapPxY: number;
  stepX: number;
  stepY: number;
}

export interface TileRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MapPixelBounds {
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * Computes exact integer-aligned tile metrics for 4 / 8 / 12 subdivision modes.
 * Zero-gap integer pixel rounding prevents subpixel black seam lines in Unity.
 */
export function getTileMetrics(
  centerWidth: number,
  centerHeight: number,
  overlapXPercent: number,
  overlapYPercent: number,
  subdivisionMode: SubdivisionMode = 4
): TileMetrics {
  const safeW = Math.max(64, Math.round(centerWidth));
  const safeH = Math.max(64, Math.round(centerHeight));

  if (subdivisionMode === 12) {
    // 2 sub-tiles span exact centerWidth with overlapXPercent overlap between them:
    // 2 * subW - subOverlapX = safeW  =>  subW = safeW / (2 - overlapXPercent / 100)
    const subW = Math.max(64, Math.round(safeW / (2 - overlapXPercent / 100)));
    const subH = Math.max(64, Math.round(safeH / (2 - overlapYPercent / 100)));
    const overlapPxX = Math.max(0, 2 * subW - safeW);
    const overlapPxY = Math.max(0, 2 * subH - safeH);
    const stepX = Math.max(1, subW - overlapPxX);
    const stepY = Math.max(1, subH - overlapPxY);
    return {
      subdivisionMode,
      centerWidth: safeW,
      centerHeight: safeH,
      tileWidth: subW,
      tileHeight: subH,
      overlapPxX,
      overlapPxY,
      stepX,
      stepY,
    };
  }

  const overlapPxX = Math.round((safeW * overlapXPercent) / 100);
  const overlapPxY = Math.round((safeH * overlapYPercent) / 100);
  return {
    subdivisionMode,
    centerWidth: safeW,
    centerHeight: safeH,
    tileWidth: safeW,
    tileHeight: safeH,
    overlapPxX,
    overlapPxY,
    stepX: Math.max(1, safeW - overlapPxX),
    stepY: Math.max(1, safeH - overlapPxY),
  };
}

export function isCenterSubcell(col: number, row: number, mode: SubdivisionMode): boolean {
  if (mode === 12) {
    return col >= 0 && col <= 1 && row >= 0 && row <= 1;
  }
  return col === 0 && row === 0;
}

export function getTileRect(col: number, row: number, metrics: TileMetrics): TileRect {
  if (metrics.subdivisionMode === 12 && col === 0 && row === 0) {
    return {
      x: 0,
      y: 0,
      width: metrics.centerWidth,
      height: metrics.centerHeight,
    };
  }
  return {
    x: Math.round(col * metrics.stepX),
    y: Math.round(row * metrics.stepY),
    width: metrics.tileWidth,
    height: metrics.tileHeight,
  };
}

export function getMapPixelBounds(
  tiles: Record<string, MapTile>,
  metrics: TileMetrics
): MapPixelBounds {
  const tileList = Object.values(tiles).filter((t) => t.status === 'generated' && t.imageDataUrl);
  if (tileList.length === 0) {
    return {
      minCol: 0,
      maxCol: 0,
      minRow: 0,
      maxRow: 0,
      cols: 1,
      rows: 1,
      originX: 0,
      originY: 0,
      width: metrics.centerWidth,
      height: metrics.centerHeight,
    };
  }

  let minCol = Infinity;
  let maxCol = -Infinity;
  let minRow = Infinity;
  let maxRow = -Infinity;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const t of tileList) {
    const r = getTileRect(t.col, t.row, metrics);
    if (t.col < minCol) minCol = t.col;
    if (t.col > maxCol) maxCol = t.col;
    if (t.row < minRow) minRow = t.row;
    if (t.row > maxRow) maxRow = t.row;
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }

  return {
    minCol,
    maxCol,
    minRow,
    maxRow,
    cols: maxCol - minCol + 1,
    rows: maxRow - minRow + 1,
    originX: Math.round(minX),
    originY: Math.round(minY),
    width: Math.max(1, Math.round(maxX - minX)),
    height: Math.max(1, Math.round(maxY - minY)),
  };
}

/**
 * Radial sorting outward from center (0,0) so center tile is always preserved on bottom
 * and outer tiles feather smoothly over their inner neighbors.
 */
export function sortTilesRadially(tileList: MapTile[]): MapTile[] {
  return [...tileList].sort((a, b) => {
    const aCenter = a.col === 0 && a.row === 0 ? 0 : 1;
    const bCenter = b.col === 0 && b.row === 0 ? 0 : 1;
    if (aCenter !== bCenter) return aCenter - bCenter;
    const distA = Math.abs(a.col) + Math.abs(a.row);
    const distB = Math.abs(b.col) + Math.abs(b.row);
    if (distA !== distB) return distA - distB;
    return a.row - b.row || a.col - b.col;
  });
}

function getIntersectionRect(a: TileRect, b: TileRect): TileRect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function classifyOverlapSide(targetRect: TileRect, inter: TileRect): TileDirection | 'corner' {
  const touchesLeft = inter.x === targetRect.x;
  const touchesRight = inter.x + inter.width === targetRect.x + targetRect.width;
  const touchesTop = inter.y === targetRect.y;
  const touchesBottom = inter.y + inter.height === targetRect.y + targetRect.height;

  const isWide = inter.width >= targetRect.width * 0.45;
  const isTall = inter.height >= targetRect.height * 0.45;

  if (touchesLeft && isTall && !touchesRight) return 'left';
  if (touchesRight && isTall && !touchesLeft) return 'right';
  if (touchesTop && isWide && !touchesBottom) return 'up';
  if (touchesBottom && isWide && !touchesTop) return 'down';
  return 'corner';
}

export function getNeighborAnchorsForCoord(
  col: number,
  row: number,
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  overlapXPercent: number,
  overlapYPercent: number
): NeighborAnchor[] {
  const targetKey = tileCoordKey(col, row);
  const targetRect = getTileRect(col, row, metrics);
  const anchors: NeighborAnchor[] = [];

  for (const tile of Object.values(tiles)) {
    if (tile.key === targetKey || tile.status !== 'generated' || !tile.imageDataUrl) continue;
    const neighborRect = getTileRect(tile.col, tile.row, metrics);
    const inter = getIntersectionRect(targetRect, neighborRect);
    if (!inter) continue;

    const side = classifyOverlapSide(targetRect, inter);
    const percent =
      side === 'left' || side === 'right'
        ? overlapXPercent
        : side === 'up' || side === 'down'
          ? overlapYPercent
          : Math.min(overlapXPercent, overlapYPercent);

    anchors.push({
      side,
      fromTileKey: tile.key,
      fromCol: tile.col,
      fromRow: tile.row,
      pixelsX: inter.width,
      pixelsY: inter.height,
      percent,
    });
  }

  return anchors;
}

export function oppositeDirection(side: TileDirection): TileDirection {
  switch (side) {
    case 'left':
      return 'right';
    case 'right':
      return 'left';
    case 'up':
      return 'down';
    case 'down':
      return 'up';
  }
}

export function directionToChinese(dir: TileDirection): string {
  switch (dir) {
    case 'up':
      return '上方';
    case 'down':
      return '下方';
    case 'left':
      return '左侧';
    case 'right':
      return '右侧';
  }
}

export function anchorSideToChinese(side: TileDirection | 'corner'): string {
  switch (side) {
    case 'left':
      return '左边缘';
    case 'right':
      return '右边缘';
    case 'up':
      return '上边缘';
    case 'down':
      return '下边缘';
    case 'corner':
      return '斜角重叠';
  }
}

/**
 * Deterministically derives the outward expansion/outpainting direction(s)
 * from the slot's known neighbor anchors.
 * Example: if a known neighbor overlaps the RIGHT edge of the target slot,
 * we preserve the RIGHT edge and outpaint toward the LEFT ("向左扩图").
 */
export function deriveExpansionDirections(
  anchors: NeighborAnchor[],
  targetCol: number,
  targetRow: number
): {
  primaryDirection: TileDirection;
  outpaintDirections: TileDirection[];
  expansionLabel: string;
  anchorSummary: string;
} {
  const dirSet = new Set<TileDirection>();

  for (const a of anchors) {
    if (a.side !== 'corner') {
      dirSet.add(oppositeDirection(a.side));
    } else {
      const dx = targetCol - a.fromCol;
      const dy = targetRow - a.fromRow;
      if (dx < 0) dirSet.add('left');
      else if (dx > 0) dirSet.add('right');
      if (dy < 0) dirSet.add('up');
      else if (dy > 0) dirSet.add('down');
    }
  }

  // Fallback by grid coordinates relative to origin (0,0) if needed
  if (dirSet.size === 0) {
    if (Math.abs(targetCol) >= Math.abs(targetRow)) {
      dirSet.add(targetCol < 0 ? 'left' : 'right');
    } else {
      dirSet.add(targetRow < 0 ? 'up' : 'down');
    }
  }

  // Canonical order: left/right first, then up/down
  const ordered: TileDirection[] = [];
  if (dirSet.has('left')) ordered.push('left');
  if (dirSet.has('right')) ordered.push('right');
  if (dirSet.has('up')) ordered.push('up');
  if (dirSet.has('down')) ordered.push('down');

  const primaryDirection = ordered[0] || 'right';

  let expansionLabel = `向${directionToChinese(primaryDirection)}扩图`;
  if (ordered.includes('left') && ordered.includes('up')) {
    expansionLabel = '向左上扩图';
  } else if (ordered.includes('right') && ordered.includes('up')) {
    expansionLabel = '向右上扩图';
  } else if (ordered.includes('left') && ordered.includes('down')) {
    expansionLabel = '向左下扩图';
  } else if (ordered.includes('right') && ordered.includes('down')) {
    expansionLabel = '向右下扩图';
  } else if (ordered.length > 2) {
    expansionLabel = '多边夹角补全';
  }

  const preservedSides = Array.from(new Set(anchors.map((a) => anchorSideToChinese(a.side))));
  const outpaintNames = ordered.map((d) => directionToChinese(d)).join('/');
  const anchorSummary =
    preservedSides.length > 0
      ? `保留${preservedSides.join('+')}原图锚点 → 向${outpaintNames}重绘`
      : `向${outpaintNames}扩图`;

  return {
    primaryDirection,
    outpaintDirections: ordered,
    expansionLabel,
    anchorSummary,
  };
}

/**
 * Dynamic Frontier Expansion Slots supporting 4-way, 8-way (with corners), and 12-way fine sub-tiles,
 * dynamically growing outward up to maxGridRadius (default 8 => 16x16 grid).
 */
export function getExpansionSlots(
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  overlapXPercent: number,
  overlapYPercent: number,
  maxGridRadius = 8
): ExpansionSlot[] {
  const generatedTiles = Object.values(tiles).filter(
    (t) => t.status === 'generated' && t.imageDataUrl
  );
  if (generatedTiles.length === 0) return [];

  const mode = metrics.subdivisionMode;
  const candidateMap = new Map<string, { col: number; row: number }>();

  const registerCandidate = (col: number, row: number) => {
    if (
      col < -maxGridRadius ||
      col > maxGridRadius ||
      row < -maxGridRadius ||
      row > maxGridRadius
    ) {
      return;
    }
    if (isCenterSubcell(col, row, mode)) return;
    const key = tileCoordKey(col, row);
    if (tiles[key]) return;
    if (!candidateMap.has(key)) {
      candidateMap.set(key, { col, row });
    }
  };

  for (const tile of generatedTiles) {
    if (mode === 12 && tile.col === 0 && tile.row === 0) {
      // Center 2x2 block [0..1, 0..1] generates its 12 surrounding sub-tiles!
      registerCandidate(0, -1);
      registerCandidate(1, -1);
      registerCandidate(-1, -1);
      registerCandidate(2, -1);

      registerCandidate(2, 0);
      registerCandidate(2, 1);

      registerCandidate(0, 2);
      registerCandidate(1, 2);
      registerCandidate(-1, 2);
      registerCandidate(2, 2);

      registerCandidate(-1, 0);
      registerCandidate(-1, 1);
      continue;
    }

    // Cardinal neighbors (always enabled across 4, 8, 12 modes for infinite outward growth)
    registerCandidate(tile.col + 1, tile.row);
    registerCandidate(tile.col - 1, tile.row);
    registerCandidate(tile.col, tile.row + 1);
    registerCandidate(tile.col, tile.row - 1);

    // Diagonal corner neighbors enabled in 8-way and 12-way modes
    if (mode === 8 || mode === 12) {
      registerCandidate(tile.col + 1, tile.row - 1);
      registerCandidate(tile.col - 1, tile.row - 1);
      registerCandidate(tile.col + 1, tile.row + 1);
      registerCandidate(tile.col - 1, tile.row + 1);
    }
  }

  const slots: ExpansionSlot[] = [];
  for (const [key, info] of candidateMap.entries()) {
    const anchors = getNeighborAnchorsForCoord(
      info.col,
      info.row,
      tiles,
      metrics,
      overlapXPercent,
      overlapYPercent
    );
    if (anchors.length === 0) continue;

    const cardinalNeighborCount = anchors.filter((a) => a.side !== 'corner').length;
    // In 4-way mode require at least one cardinal overlap
    if (mode === 4 && cardinalNeighborCount === 0) continue;

    const dirInfo = deriveExpansionDirections(anchors, info.col, info.row);

    slots.push({
      key,
      col: info.col,
      row: info.row,
      neighbors: anchors,
      cardinalNeighborCount,
      primaryDirection: dirInfo.primaryDirection,
      outpaintDirections: dirInfo.outpaintDirections,
      expansionLabel: dirInfo.expansionLabel,
    });
  }

  return slots.sort(
    (a, b) =>
      b.cardinalNeighborCount - a.cardinalNeighborCount ||
      b.neighbors.length - a.neighbors.length ||
      a.row - b.row ||
      a.col - b.col
  );
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法加载图像资源'));
    img.src = src;
  });
}

/**
 * Converts any imported image (JPG/WebP/PNG) into a genuine PNG Data URL.
 */
export async function ensurePngDataUrl(
  srcUrl: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(srcUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器 Canvas 2D 上下文不可用');
  ctx.drawImage(img, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

export async function normalizeImageToTileSize(
  imageDataUrl: string,
  targetWidth: number,
  targetHeight: number
): Promise<string> {
  const img = await loadImageElement(imageDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return imageDataUrl;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const dstRatio = targetWidth / Math.max(1, targetHeight);
  const ratioDiff = Math.abs(srcRatio - dstRatio) / dstRatio;

  // When aspect ratio is within 4% (e.g. 8px/16px/32px alignment snapping), map 1:1 to preserve overlap edge alignment
  if (ratioDiff <= 0.04) {
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    return canvas.toDataURL('image/png');
  }

  const scale = Math.max(targetWidth / img.naturalWidth, targetHeight / img.naturalHeight);
  const drawW = img.naturalWidth * scale;
  const drawH = img.naturalHeight * scale;
  const dx = (targetWidth - drawW) / 2;
  const dy = (targetHeight - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
  return canvas.toDataURL('image/png');
}

/**
 * Crops the exact [overlap + newly outpainted] tile window from a padded ComfyUI outpaint panorama
 * using normalized coordinates (0..1), returning a clean PNG ready for exact tile stitching.
 */
export async function cropOutpaintResultToTile(
  imageDataUrl: string,
  cropNormX: number,
  cropNormY: number,
  cropNormW: number,
  cropNormH: number
): Promise<string> {
  const img = await loadImageElement(imageDataUrl);
  const sx = Math.max(0, Math.round(img.naturalWidth * cropNormX));
  const sy = Math.max(0, Math.round(img.naturalHeight * cropNormY));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(img.naturalWidth * cropNormW)));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(img.naturalHeight * cropNormH)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return imageDataUrl;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL('image/png');
}

export function snapToAlignment(
  n: number,
  step: AlignmentStep = 8,
  minPx = 64
): number {
  const safeMin = Math.max(minPx, step * 4);
  return Math.max(safeMin, Math.round(n / step) * step);
}

function snapToMultipleOf8(n: number): number {
  return snapToAlignment(n, 8, 64);
}

/**
 * Generates normalized (0..1) alpha stop pairs for both CSS maskImage and Canvas destination-in gradients.
 * Keeps the inner `protectRatio` of the overlap band at alpha=0 (100% original neighbor preserved),
 * then transitions smoothly via either linear or smoothstep curve to alpha=1.
 */
export function buildFeatherGradientStops(
  curve: FeatherCurveMode = 'smoothstep',
  protectRatio = 0.2
): Array<{ offset: number; alpha: number }> {
  const p = Math.max(0, Math.min(0.5, protectRatio));
  const stops: Array<{ offset: number; alpha: number }> = [];
  if (p > 0.001) {
    stops.push({ offset: 0, alpha: 0 });
    stops.push({ offset: p, alpha: 0 });
  } else {
    stops.push({ offset: 0, alpha: 0 });
  }

  if (curve === 'linear') {
    stops.push({ offset: 1, alpha: 1 });
    return stops;
  }

  const samples = 6;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const smooth = t * t * (3 - 2 * t);
    const offset = p + (1 - p) * t;
    stops.push({ offset: Math.min(1, offset), alpha: smooth });
  }
  return stops;
}

function sampleMeanRgbCss(img: HTMLImageElement): string {
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '#1E242B';
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      n++;
    }
    if (n === 0) return '#1E242B';
    return `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})`;
  } catch {
    return '#1E242B';
  }
}

/**
 * Crops exact overlap intersections from all adjacent generated tiles (cardinal + corners + 12-subdiv)
 * and synthesizes:
 * 1) Reference composite PNG (neighbor overlap strips placed on exact matching edge(s), optionally with 2:1 guides)
 * 2) ComfyUI seamless mirror-blurred inpaint reference PNG (zero dark-edge bleed)
 * 3) ComfyUI unpadded clean edge context payload (`comfyPadContext`) with exact alignment & crop window
 * 4) Binary outpaint mask PNG
 */
export async function buildOverlapComposite(
  targetCol: number,
  targetRow: number,
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  overlapXPercent: number,
  overlapYPercent: number,
  options?: {
    guides?: ContinuityGuideLine[];
    sliceTo1024?: boolean;
    inferenceSize?: InferenceSizeConfig;
    styleAnchorConfig?: StyleAnchorConfig;
    invertMask?: boolean;
  }
): Promise<OverlapCompositeResult> {
  const targetRect = getTileRect(targetCol, targetRow, metrics);
  const anchors = getNeighborAnchorsForCoord(
    targetCol,
    targetRow,
    tiles,
    metrics,
    overlapXPercent,
    overlapYPercent
  );
  const dirInfo = deriveExpansionDirections(anchors, targetCol, targetRow);
  const maskInverted = Boolean(options?.invertMask);

  const sizeCfg: InferenceSizeConfig = options?.inferenceSize
    ? options.inferenceSize
    : {
        ...DEFAULT_INFERENCE_SIZE_CONFIG,
        maxEdgePx: options?.sliceTo1024 === false ? 4096 : 1024,
      };
  const alignStep: AlignmentStep = sizeCfg.alignmentStep || 8;
  const maxEdgeBudget = Math.max(256, Math.min(4096, Math.round(sizeCfg.maxEdgePx || 1024)));

  let inferWidth = targetRect.width;
  let inferHeight = targetRect.height;

  if (Math.max(inferWidth, inferHeight) > maxEdgeBudget) {
    const ratio = maxEdgeBudget / Math.max(inferWidth, inferHeight);
    inferWidth = snapToAlignment(inferWidth * ratio, alignStep);
    inferHeight = snapToAlignment(inferHeight * ratio, alignStep);
  } else {
    inferWidth = snapToAlignment(inferWidth, alignStep);
    inferHeight = snapToAlignment(inferHeight, alignStep);
  }

  const scaleX = inferWidth / targetRect.width;
  const scaleY = inferHeight / targetRect.height;

  const refCanvas = document.createElement('canvas');
  refCanvas.width = inferWidth;
  refCanvas.height = inferHeight;
  const refCtx = refCanvas.getContext('2d');

  // Dedicated ComfyUI Inpaint canvas: mirror-blurred seamless style continuation + crisp lossless anchor edges
  const comfyInpaintCanvas = document.createElement('canvas');
  comfyInpaintCanvas.width = inferWidth;
  comfyInpaintCanvas.height = inferHeight;
  const comfyInpaintCtx = comfyInpaintCanvas.getContext('2d');

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = inferWidth;
  maskCanvas.height = inferHeight;
  const maskCtx = maskCanvas.getContext('2d');

  if (!refCtx || !comfyInpaintCtx || !maskCtx) {
    throw new Error('浏览器 Canvas 2D 上下文不可用');
  }

  refCtx.fillStyle = '#1E242B';
  refCtx.fillRect(0, 0, inferWidth, inferHeight);

  const outpaintMaskColor = maskInverted ? '#000000' : '#FFFFFF';
  const preserveMaskColor = maskInverted ? '#FFFFFF' : '#000000';

  maskCtx.fillStyle = outpaintMaskColor;
  maskCtx.fillRect(0, 0, inferWidth, inferHeight);

  // Paint all overlapping neighbor intersections (radially ordered so center tile pixels take priority)
  const orderedAnchors = [...anchors].sort((a, b) => {
    const aCenter = a.fromCol === 0 && a.fromRow === 0 ? 1 : 0;
    const bCenter = b.fromCol === 0 && b.fromRow === 0 ? 1 : 0;
    return aCenter - bCenter;
  });

  type LoadedAnchorDraw = {
    anchor: NeighborAnchor;
    neighbor: MapTile;
    img: HTMLImageElement;
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    x1: number;
    y1: number;
    dw: number;
    dh: number;
  };

  const loadedDraws: LoadedAnchorDraw[] = [];

  for (const anchor of orderedAnchors) {
    const neighbor = tiles[anchor.fromTileKey];
    if (!neighbor?.imageDataUrl) continue;
    const neighborRect = getTileRect(neighbor.col, neighbor.row, metrics);
    const inter = getIntersectionRect(targetRect, neighborRect);
    if (!inter) continue;

    const img = await loadImageElement(neighbor.imageDataUrl);
    const imgScaleX = img.naturalWidth / neighborRect.width;
    const imgScaleY = img.naturalHeight / neighborRect.height;

    const sx = Math.max(0, (inter.x - neighborRect.x) * imgScaleX);
    const sy = Math.max(0, (inter.y - neighborRect.y) * imgScaleY);
    const sw = Math.min(img.naturalWidth - sx, inter.width * imgScaleX);
    const sh = Math.min(img.naturalHeight - sy, inter.height * imgScaleY);

    const x1 = Math.max(0, Math.round((inter.x - targetRect.x) * scaleX));
    const y1 = Math.max(0, Math.round((inter.y - targetRect.y) * scaleY));
    const x2 = Math.min(inferWidth, Math.round((inter.x + inter.width - targetRect.x) * scaleX));
    const y2 = Math.min(inferHeight, Math.round((inter.y + inter.height - targetRect.y) * scaleY));
    const dw = Math.max(1, x2 - x1);
    const dh = Math.max(1, y2 - y1);

    loadedDraws.push({ anchor, neighbor, img, sx, sy, sw, sh, x1, y1, dw, dh });
  }

  // Build seamless mirror-extended & softly blurred tone base for ComfyUI Mask-Inpaint (eliminates dark gray seam bleed)
  if (loadedDraws.length > 0) {
    const primaryDraw = loadedDraws[loadedDraws.length - 1];
    // Pre-fill opaque mean tone from primary neighbor so Gaussian blur never bleeds transparent/dark edges
    comfyInpaintCtx.fillStyle = sampleMeanRgbCss(primaryDraw.img);
    comfyInpaintCtx.fillRect(0, 0, inferWidth, inferHeight);

    comfyInpaintCtx.save();
    comfyInpaintCtx.filter = 'blur(26px)';
    // Base style tone from the primary neighbor tile (slightly overscaled to prevent edge transparency)
    comfyInpaintCtx.drawImage(
      primaryDraw.img,
      0,
      0,
      primaryDraw.img.naturalWidth,
      primaryDraw.img.naturalHeight,
      -32,
      -32,
      inferWidth + 64,
      inferHeight + 64
    );

    // Mirror-stretch each cardinal overlap strip smoothly outward so edge colors match 100% at the mask seam
    for (const d of loadedDraws) {
      if (d.anchor.side === 'left') {
        comfyInpaintCtx.save();
        comfyInpaintCtx.translate(inferWidth + d.x1 + d.dw, 0);
        comfyInpaintCtx.scale(-1, 1);
        comfyInpaintCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, d.x1 + d.dw, d.y1, inferWidth - d.dw + 32, d.dh);
        comfyInpaintCtx.restore();
      } else if (d.anchor.side === 'right') {
        comfyInpaintCtx.save();
        comfyInpaintCtx.translate(d.x1, 0);
        comfyInpaintCtx.scale(-1, 1);
        comfyInpaintCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, 0, d.y1, d.x1 + 32, d.dh);
        comfyInpaintCtx.restore();
      } else if (d.anchor.side === 'up') {
        comfyInpaintCtx.save();
        comfyInpaintCtx.translate(0, inferHeight + d.y1 + d.dh);
        comfyInpaintCtx.scale(1, -1);
        comfyInpaintCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, d.x1, d.y1 + d.dh, d.dw, inferHeight - d.dh + 32);
        comfyInpaintCtx.restore();
      } else if (d.anchor.side === 'down') {
        comfyInpaintCtx.save();
        comfyInpaintCtx.translate(0, d.y1);
        comfyInpaintCtx.scale(1, -1);
        comfyInpaintCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, d.x1, 0, d.dw, d.y1 + 32);
        comfyInpaintCtx.restore();
      }
    }
    comfyInpaintCtx.restore();
  } else {
    comfyInpaintCtx.fillStyle = '#1E242B';
    comfyInpaintCtx.fillRect(0, 0, inferWidth, inferHeight);
  }

  // Paint 100% lossless, untouched original neighbor overlap strips onto both canvases and mark preserve mask
  for (const d of loadedDraws) {
    refCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, d.x1, d.y1, d.dw, d.dh);
    comfyInpaintCtx.drawImage(d.img, d.sx, d.sy, d.sw, d.sh, d.x1, d.y1, d.dw, d.dh);
    maskCtx.fillStyle = preserveMaskColor;
    maskCtx.fillRect(d.x1, d.y1, d.dw, d.dh);
  }

  // Stamp optional 2:1 Edge Continuity Guide Lines subtly onto reference images
  const guides = options?.guides ?? [];
  if (guides.length > 0) {
    for (const ctxTarget of [refCtx, comfyInpaintCtx]) {
      ctxTarget.save();
      ctxTarget.lineCap = 'round';
      ctxTarget.lineJoin = 'round';
      for (const guide of guides) {
        if (guide.points.length < 2) continue;
        const meta = GUIDE_KIND_META[guide.kind];
        ctxTarget.beginPath();
        ctxTarget.moveTo(guide.points[0].x * scaleX, guide.points[0].y * scaleY);
        for (let i = 1; i < guide.points.length; i++) {
          ctxTarget.lineTo(guide.points[i].x * scaleX, guide.points[i].y * scaleY);
        }
        ctxTarget.strokeStyle = meta.color;
        ctxTarget.globalAlpha = 0.65;
        ctxTarget.lineWidth = Math.max(8, 18 * scaleX);
        ctxTarget.stroke();
      }
      ctxTarget.restore();
    }
  }

  // Build clean unpadded rich edge context payload for ComfyUI ImagePadForOutpaint workflows
  let comfyPadContext: ComfyPadContextPayload | undefined;
  if (dirInfo.outpaintDirections.length === 1) {
    const outDir = dirInfo.outpaintDirections[0];
    const neededAnchorSide: TileDirection =
      outDir === 'right' ? 'left' : outDir === 'left' ? 'right' : outDir === 'down' ? 'up' : 'down';
    const cardinalDraw =
      loadedDraws.find((d) => d.anchor.side === neededAnchorSide) ??
      loadedDraws.find((d) => d.anchor.side !== 'corner');

    if (cardinalDraw) {
      const isHoriz = outDir === 'left' || outDir === 'right';
      const ovRatio = Math.max(0.05, Math.min(0.45, (isHoriz ? overlapXPercent : overlapYPercent) / 100));
      const minCtx = Math.max(0.25, Math.min(0.6, sizeCfg.padContextMinRatio ?? 0.45));
      const maxCtx = Math.max(minCtx, Math.min(0.8, sizeCfg.padContextMaxRatio ?? 0.65));
      const ctxRatio = Math.min(maxCtx, Math.max(minCtx, ovRatio + 0.3));
      const stepRatio = 1 - ovRatio;

      const srcImg = cardinalDraw.img;
      let cropSrcX = 0;
      let cropSrcY = 0;
      let cropSrcW = srcImg.naturalWidth;
      let cropSrcH = srcImg.naturalHeight;

      if (outDir === 'right') {
        cropSrcW = Math.max(1, Math.round(srcImg.naturalWidth * ctxRatio));
        cropSrcX = srcImg.naturalWidth - cropSrcW;
      } else if (outDir === 'left') {
        cropSrcW = Math.max(1, Math.round(srcImg.naturalWidth * ctxRatio));
        cropSrcX = 0;
      } else if (outDir === 'down') {
        cropSrcH = Math.max(1, Math.round(srcImg.naturalHeight * ctxRatio));
        cropSrcY = srcImg.naturalHeight - cropSrcH;
      } else {
        cropSrcH = Math.max(1, Math.round(srcImg.naturalHeight * ctxRatio));
        cropSrcY = 0;
      }

      // Use exact realized crop ratio so normalized crop window stays subpixel-accurate after snapping
      const actualCtxRatio = isHoriz
        ? cropSrcW / Math.max(1, srcImg.naturalWidth)
        : cropSrcH / Math.max(1, srcImg.naturalHeight);

      const rawTotalW = isHoriz
        ? targetRect.width * (actualCtxRatio + stepRatio)
        : targetRect.width;
      const rawTotalH = isHoriz
        ? targetRect.height
        : targetRect.height * (actualCtxRatio + stepRatio);
      const padScale =
        Math.max(rawTotalW, rawTotalH) > maxEdgeBudget
          ? maxEdgeBudget / Math.max(rawTotalW, rawTotalH)
          : 1;

      const sourceWidth = snapToAlignment(
        (isHoriz ? targetRect.width * actualCtxRatio : targetRect.width) * padScale,
        alignStep
      );
      const sourceHeight = snapToAlignment(
        (isHoriz ? targetRect.height : targetRect.height * actualCtxRatio) * padScale,
        alignStep
      );
      const padPx = snapToAlignment(
        (isHoriz ? targetRect.width * stepRatio : targetRect.height * stepRatio) * padScale,
        alignStep
      );

      const padLeft = outDir === 'left' ? padPx : 0;
      const padRight = outDir === 'right' ? padPx : 0;
      const padTop = outDir === 'up' ? padPx : 0;
      const padBottom = outDir === 'down' ? padPx : 0;
      const totalWidth = sourceWidth + padLeft + padRight;
      const totalHeight = sourceHeight + padTop + padBottom;

      const padSrcCanvas = document.createElement('canvas');
      padSrcCanvas.width = sourceWidth;
      padSrcCanvas.height = sourceHeight;
      const padSrcCtx = padSrcCanvas.getContext('2d');
      if (padSrcCtx) {
        padSrcCtx.imageSmoothingEnabled = true;
        padSrcCtx.imageSmoothingQuality = 'high';
        padSrcCtx.drawImage(
          srcImg,
          cropSrcX,
          cropSrcY,
          cropSrcW,
          cropSrcH,
          0,
          0,
          sourceWidth,
          sourceHeight
        );

        let cropNormX = 0;
        let cropNormY = 0;
        let cropNormW = 1;
        let cropNormH = 1;

        if (isHoriz) {
          const ovPx = sourceWidth * (ovRatio / Math.max(0.05, actualCtxRatio));
          const keepW = ovPx + padPx;
          cropNormW = Math.min(1, keepW / totalWidth);
          cropNormX = outDir === 'right' ? Math.max(0, 1 - cropNormW) : 0;
        } else {
          const ovPx = sourceHeight * (ovRatio / Math.max(0.05, actualCtxRatio));
          const keepH = ovPx + padPx;
          cropNormH = Math.min(1, keepH / totalHeight);
          cropNormY = outDir === 'down' ? Math.max(0, 1 - cropNormH) : 0;
        }

        comfyPadContext = {
          sourceDataUrl: padSrcCanvas.toDataURL('image/png'),
          sourceWidth,
          sourceHeight,
          direction: outDir,
          padLeft,
          padRight,
          padTop,
          padBottom,
          totalWidth,
          totalHeight,
          cropNormX,
          cropNormY,
          cropNormW,
          cropNormH,
        };
      }
    }
  }

  // Resolve Style Reference image according to user's StyleAnchorConfig strategy
  const styleAnchorCfg = options?.styleAnchorConfig;
  const styleSource = styleAnchorCfg?.source ?? 'center_tile';
  const maxStyleEdge = Math.max(256, Math.min(2048, styleAnchorCfg?.maxAnchorEdgePx ?? 1024));

  let rawStyleSourceUrl: string | undefined;
  let styleReferenceLabel: string | undefined;

  if (styleSource === 'center_tile') {
    rawStyleSourceUrl = tiles['0,0']?.imageDataUrl;
    styleReferenceLabel = '中心主图 (0, 0)';
  } else if (styleSource === 'nearest_neighbor') {
    const primaryNeighbor = loadedDraws[loadedDraws.length - 1]?.neighbor;
    rawStyleSourceUrl = primaryNeighbor?.imageDataUrl || tiles['0,0']?.imageDataUrl;
    styleReferenceLabel = primaryNeighbor
      ? `紧邻分块 (${primaryNeighbor.col}, ${primaryNeighbor.row})`
      : '中心主图 (0, 0)';
  } else if (styleSource === 'custom_anchor') {
    rawStyleSourceUrl = styleAnchorCfg?.customAnchorDataUrl || tiles['0,0']?.imageDataUrl;
    styleReferenceLabel = styleAnchorCfg?.customAnchorDataUrl ? '自定义风格锚点图' : '中心主图 (回退)';
  } else {
    rawStyleSourceUrl = undefined;
    styleReferenceLabel = '已关闭';
  }

  let centerStyleReferenceDataUrl: string | undefined;
  if (rawStyleSourceUrl) {
    try {
      const styleImg = await loadImageElement(rawStyleSourceUrl);
      const maxDim = Math.max(styleImg.naturalWidth, styleImg.naturalHeight);
      if (maxDim <= maxStyleEdge) {
        centerStyleReferenceDataUrl = rawStyleSourceUrl;
      } else {
        const s = maxStyleEdge / maxDim;
        const styleCanvas = document.createElement('canvas');
        styleCanvas.width = snapToAlignment(styleImg.naturalWidth * s, alignStep);
        styleCanvas.height = snapToAlignment(styleImg.naturalHeight * s, alignStep);
        const sCtx = styleCanvas.getContext('2d');
        if (sCtx) {
          sCtx.imageSmoothingEnabled = true;
          sCtx.imageSmoothingQuality = 'high';
          sCtx.drawImage(styleImg, 0, 0, styleCanvas.width, styleCanvas.height);
          centerStyleReferenceDataUrl = styleCanvas.toDataURL('image/png');
        }
      }
    } catch {
      centerStyleReferenceDataUrl = rawStyleSourceUrl;
    }
  }

  const directionParts = anchors.map((a) => {
    if (a.side === 'left') return 'extending rightward from the preserved left overlap strip';
    if (a.side === 'right') return 'extending leftward from the preserved right overlap strip';
    if (a.side === 'up') return 'extending downward from the preserved top overlap strip';
    if (a.side === 'down') return 'extending upward from the preserved bottom overlap strip';
    return 'continuing diagonally from an adjacent corner overlap';
  });

  const guideHint =
    guides.length > 0
      ? ` Follow the painted 2:1 continuity guide paths (${Array.from(
          new Set(guides.map((g) => GUIDE_KIND_META[g.kind].label))
        ).join(', ')}) seamlessly.`
      : '';

  const outpaintNames = dirInfo.outpaintDirections.map((d) => directionToChinese(d)).join('/');
  const preservedNames = Array.from(
    new Set(anchors.map((a) => anchorSideToChinese(a.side)))
  ).join('+');
  const maskLegend = maskInverted
    ? `黑区=${outpaintNames}重绘 · 白区=${preservedNames || '原图'}保留`
    : `白区=${outpaintNames}重绘 · 黑区=${preservedNames || '原图'}保留`;

  return {
    referenceDataUrl: refCanvas.toDataURL('image/png'),
    comfyInpaintReferenceDataUrl: comfyInpaintCanvas.toDataURL('image/png'),
    comfyPadContext,
    centerStyleReferenceDataUrl,
    styleReferenceLabel,
    maskDataUrl: maskCanvas.toDataURL('image/png'),
    width: targetRect.width,
    height: targetRect.height,
    inferWidth,
    inferHeight,
    alignmentStep: alignStep,
    anchors,
    primaryDirection: dirInfo.primaryDirection,
    outpaintDirections: dirInfo.outpaintDirections,
    expansionLabel: dirInfo.expansionLabel,
    anchorSummary: dirInfo.anchorSummary,
    maskLegend,
    maskInverted,
    directionDescription:
      (directionParts.length > 0
        ? `Target grid (${targetCol}, ${targetRow}), ${directionParts.join(' and ')}`
        : `Target grid (${targetCol}, ${targetRow})`) + guideHint,
  };
}

/**
 * Renders all generated tiles radially from center with multi-edge alpha feathering
 * plus any seam inpaint patches onto a single seamless stitched canvas/PNG.
 */
export async function renderStitchedMapCanvas(
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  inpaintPatches: InpaintPatch[] = [],
  blendConfig: TileBlendConfig = DEFAULT_TILE_BLEND_CONFIG
): Promise<{ canvas: HTMLCanvasElement; bounds: MapPixelBounds } | null> {
  const generated = sortTilesRadially(
    Object.values(tiles).filter((t) => t.status === 'generated' && t.imageDataUrl)
  );
  if (generated.length === 0) return null;

  const bounds = getMapPixelBounds(tiles, metrics);
  const canvas = document.createElement('canvas');
  canvas.width = bounds.width;
  canvas.height = bounds.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const drawnTiles: Array<{ tile: MapTile; rect: TileRect }> = [];
  const stops = buildFeatherGradientStops(
    blendConfig.featherCurve,
    blendConfig.overlapProtectRatio
  );

  for (const tile of generated) {
    const img = await loadImageElement(tile.imageDataUrl);
    const rect = getTileRect(tile.col, tile.row, metrics);
    const dx = rect.x - bounds.originX;
    const dy = rect.y - bounds.originY;

    // Detect which edges overlap already-drawn inner tiles
    let leftOverlap = 0;
    let rightOverlap = 0;
    let topOverlap = 0;
    let bottomOverlap = 0;

    for (const prev of drawnTiles) {
      const inter = getIntersectionRect(rect, prev.rect);
      if (!inter) continue;
      const side = classifyOverlapSide(rect, inter);
      if (side === 'left') leftOverlap = Math.max(leftOverlap, inter.width);
      if (side === 'right') rightOverlap = Math.max(rightOverlap, inter.width);
      if (side === 'up') topOverlap = Math.max(topOverlap, inter.height);
      if (side === 'down') bottomOverlap = Math.max(bottomOverlap, inter.height);
    }

    const hasOverlap =
      leftOverlap > 0 || rightOverlap > 0 || topOverlap > 0 || bottomOverlap > 0;

    if (!hasOverlap || !blendConfig.featherEnabled) {
      ctx.drawImage(img, dx, dy, rect.width, rect.height);
    } else {
      const temp = document.createElement('canvas');
      temp.width = rect.width;
      temp.height = rect.height;
      const tCtx = temp.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(img, 0, 0, rect.width, rect.height);
        tCtx.globalCompositeOperation = 'destination-in';

        if (leftOverlap > 0) {
          const grad = tCtx.createLinearGradient(0, 0, leftOverlap, 0);
          for (const s of stops) grad.addColorStop(s.offset, `rgba(0,0,0,${s.alpha.toFixed(4)})`);
          tCtx.fillStyle = grad;
          tCtx.fillRect(0, 0, leftOverlap, rect.height);
          tCtx.fillStyle = 'rgba(0,0,0,1)';
          tCtx.fillRect(leftOverlap, 0, rect.width - leftOverlap, rect.height);
        }
        if (rightOverlap > 0) {
          const startX = rect.width - rightOverlap;
          const grad = tCtx.createLinearGradient(rect.width, 0, startX, 0);
          for (const s of stops) grad.addColorStop(s.offset, `rgba(0,0,0,${s.alpha.toFixed(4)})`);
          tCtx.fillStyle = grad;
          tCtx.fillRect(startX, 0, rightOverlap, rect.height);
          tCtx.fillStyle = 'rgba(0,0,0,1)';
          tCtx.fillRect(0, 0, startX, rect.height);
        }
        if (topOverlap > 0) {
          const grad = tCtx.createLinearGradient(0, 0, 0, topOverlap);
          for (const s of stops) grad.addColorStop(s.offset, `rgba(0,0,0,${s.alpha.toFixed(4)})`);
          tCtx.fillStyle = grad;
          tCtx.fillRect(0, 0, rect.width, topOverlap);
          tCtx.fillStyle = 'rgba(0,0,0,1)';
          tCtx.fillRect(0, topOverlap, rect.width, rect.height - topOverlap);
        }
        if (bottomOverlap > 0) {
          const startY = rect.height - bottomOverlap;
          const grad = tCtx.createLinearGradient(0, rect.height, 0, startY);
          for (const s of stops) grad.addColorStop(s.offset, `rgba(0,0,0,${s.alpha.toFixed(4)})`);
          tCtx.fillStyle = grad;
          tCtx.fillRect(0, startY, rect.width, bottomOverlap);
          tCtx.fillStyle = 'rgba(0,0,0,1)';
          tCtx.fillRect(0, 0, rect.width, startY);
        }

        ctx.drawImage(temp, dx, dy);
      } else {
        ctx.drawImage(img, dx, dy, rect.width, rect.height);
      }
    }

    drawnTiles.push({ tile, rect });
  }

  // Composite seam inpaint patches on top
  for (const patch of inpaintPatches) {
    try {
      const pImg = await loadImageElement(patch.imageDataUrl);
      ctx.drawImage(
        pImg,
        patch.x - bounds.originX,
        patch.y - bounds.originY,
        patch.width,
        patch.height
      );
    } catch {
      // ignore corrupted patch
    }
  }

  return { canvas, bounds };
}

export async function renderStitchedMapDataUrl(
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  inpaintPatches: InpaintPatch[] = [],
  blendConfig: TileBlendConfig = DEFAULT_TILE_BLEND_CONFIG
): Promise<string | null> {
  const res = await renderStitchedMapCanvas(tiles, metrics, inpaintPatches, blendConfig);
  return res ? res.canvas.toDataURL('image/png') : null;
}

/**
 * Extracts a polygon region from the stitched map as a crisp transparent-background PNG prop,
 * plus calculates tight world bounds and default Bottom Pivot (pivotY).
 */
export async function extractPropFromStitchedMap(
  points: Point[],
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  inpaintPatches: InpaintPatch[] = []
): Promise<{
  imageDataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pivotY: number;
}> {
  const stitched = await renderStitchedMapCanvas(tiles, metrics, inpaintPatches);
  if (!stitched) {
    throw new Error('画布中没有已生成的地图图像，无法裁切独立物件。');
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const x = Math.floor(minX);
  const y = Math.floor(minY);
  const width = Math.max(8, Math.ceil(maxX - x));
  const height = Math.max(8, Math.ceil(maxY - y));

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 上下文不可用');

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(points[0].x - x, points[0].y - y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x - x, points[i].y - y);
  }
  ctx.closePath();
  ctx.clip();

  ctx.drawImage(
    stitched.canvas,
    x - stitched.bounds.originX,
    y - stitched.bounds.originY,
    width,
    height,
    0,
    0,
    width,
    height
  );
  ctx.restore();

  return {
    imageDataUrl: out.toDataURL('image/png'),
    x,
    y,
    width,
    height,
    pivotY: y + height, // Default Y-Sort baseline at bottom of extracted prop
  };
}

/**
 * Builds a padded local bounding box reference + feathered brush mask for Seam Inpainting
 * OR for filling a polygon hole on the ground after prop extraction.
 */
export async function buildLocalInpaintCrop(
  mode: 'brush' | 'polygon',
  strokesOrPolygon: Point[][],
  brushRadius: number,
  tiles: Record<string, MapTile>,
  metrics: TileMetrics,
  inpaintPatches: InpaintPatch[] = [],
  sliceTo1024 = true,
  invertMask = false
): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
  referenceDataUrl: string;
  maskDataUrl: string;
  softAlphaMaskCanvas: HTMLCanvasElement;
}> {
  const stitched = await renderStitchedMapCanvas(tiles, metrics, inpaintPatches);
  if (!stitched) throw new Error('请先导入地图主图后再进行局部重绘。');

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const stroke of strokesOrPolygon) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const contextPad = Math.max(96, brushRadius * 3);
  const bx1 = Math.max(stitched.bounds.originX, Math.floor(minX - contextPad));
  const by1 = Math.max(stitched.bounds.originY, Math.floor(minY - contextPad));
  const bx2 = Math.min(
    stitched.bounds.originX + stitched.bounds.width,
    Math.ceil(maxX + contextPad)
  );
  const by2 = Math.min(
    stitched.bounds.originY + stitched.bounds.height,
    Math.ceil(maxY + contextPad)
  );

  const width = Math.max(64, bx2 - bx1);
  const height = Math.max(64, by2 - by1);

  let inferW = width;
  let inferH = height;
  if (sliceTo1024 && Math.max(inferW, inferH) > 1024) {
    const ratio = 1024 / Math.max(inferW, inferH);
    inferW = snapToMultipleOf8(inferW * ratio);
    inferH = snapToMultipleOf8(inferH * ratio);
  }

  const refCanvas = document.createElement('canvas');
  refCanvas.width = inferW;
  refCanvas.height = inferH;
  const refCtx = refCanvas.getContext('2d')!;
  refCtx.drawImage(
    stitched.canvas,
    bx1 - stitched.bounds.originX,
    by1 - stitched.bounds.originY,
    width,
    height,
    0,
    0,
    inferW,
    inferH
  );

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = inferW;
  maskCanvas.height = inferH;
  const maskCtx = maskCanvas.getContext('2d')!;
  maskCtx.fillStyle = invertMask ? '#FFFFFF' : '#000000';
  maskCtx.fillRect(0, 0, inferW, inferH);

  // Soft alpha mask at native crop resolution for feathered patch compositing back to canvas
  const softAlphaMaskCanvas = document.createElement('canvas');
  softAlphaMaskCanvas.width = width;
  softAlphaMaskCanvas.height = height;
  const softCtx = softAlphaMaskCanvas.getContext('2d')!;
  softCtx.clearRect(0, 0, width, height);

  const sx = inferW / width;
  const sy = inferH / height;

  const paintShape = (
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    color: string,
    blurPx: number
  ) => {
    ctx.save();
    if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pts of strokesOrPolygon) {
      if (pts.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo((pts[0].x - bx1) * scaleX, (pts[0].y - by1) * scaleY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo((pts[i].x - bx1) * scaleX, (pts[i].y - by1) * scaleY);
      }
      if (mode === 'polygon') {
        ctx.closePath();
        ctx.fill();
      } else {
        if (pts.length === 1) {
          ctx.arc(
            (pts[0].x - bx1) * scaleX,
            (pts[0].y - by1) * scaleY,
            brushRadius * scaleX,
            0,
            Math.PI * 2
          );
          ctx.fill();
        } else {
          ctx.lineWidth = brushRadius * 2 * scaleX;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  };

  paintShape(maskCtx, sx, sy, invertMask ? '#000000' : '#FFFFFF', 0);
  paintShape(softCtx, 1, 1, '#FFFFFF', Math.max(6, Math.round(brushRadius * 0.35)));

  return {
    x: bx1,
    y: by1,
    width,
    height,
    referenceDataUrl: refCanvas.toDataURL('image/png'),
    maskDataUrl: maskCanvas.toDataURL('image/png'),
    softAlphaMaskCanvas,
  };
}

/**
 * Applies soft feathered alpha mask onto a returned inpaint image so only the brushed/masked area
 * blends smoothly onto the underlying map without hard rectangular edges.
 */
export async function applyFeatheredPatchMask(
  generatedDataUrl: string,
  softAlphaMaskCanvas: HTMLCanvasElement
): Promise<string> {
  const img = await loadImageElement(generatedDataUrl);
  const w = softAlphaMaskCanvas.width;
  const h = softAlphaMaskCanvas.height;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(softAlphaMaskCanvas, 0, 0, w, h);
  return out.toDataURL('image/png');
}

export function getPolygonCentroid(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

export function getPolygonMaxY(points: Point[]): number {
  if (points.length === 0) return 0;
  return Math.max(...points.map((p) => p.y));
}

export function findOwningTileKeyForPoint(
  pt: Point,
  tiles: Record<string, MapTile>,
  metrics: TileMetrics
): string | null {
  // Check outer tiles first so overlapping annotations attach to the top visible tile
  const ordered = sortTilesRadially(
    Object.values(tiles).filter((t) => t.status === 'generated')
  ).reverse();

  for (const tile of ordered) {
    const r = getTileRect(tile.col, tile.row, metrics);
    if (pt.x >= r.x && pt.x <= r.x + r.width && pt.y >= r.y && pt.y <= r.y + r.height) {
      return tile.key;
    }
  }
  return null;
}

export function findOwningTileKey(
  points: Point[],
  tiles: Record<string, MapTile>,
  metrics: TileMetrics
): string | null {
  return findOwningTileKeyForPoint(getPolygonCentroid(points), tiles, metrics);
}

/**
 * Closed-loop-safe Douglas-Peucker simplification:
 * Prevents freehand circles/loops from collapsing into < 3 points or emitting duplicate closing vertices.
 */
function perpendicularDistance(pt: Point, lineStart: Point, lineEnd: Point): number {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const mag = Math.hypot(dx, dy);
  if (mag === 0) return Math.hypot(pt.x - lineStart.x, pt.y - lineStart.y);
  const u = ((pt.x - lineStart.x) * dx + (pt.y - lineStart.y) * dy) / (mag * mag);
  const closestX = lineStart.x + u * dx;
  const closestY = lineStart.y + u * dy;
  return Math.hypot(pt.x - closestX, pt.y - closestY);
}

function dpSimplifyOpen(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpendicularDistance(points[i], points[0], points[end]);
    if (d > maxDist) {
      index = i;
      maxDist = d;
    }
  }
  if (maxDist > tolerance) {
    const left = dpSimplifyOpen(points.slice(0, index + 1), tolerance);
    const right = dpSimplifyOpen(points.slice(index), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}

export function simplifyFreehandPath(rawPoints: Point[], tolerance = 5): Point[] {
  if (rawPoints.length <= 3) return rawPoints;

  // Deduplicate adjacent identical points
  const pts: Point[] = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(rawPoints[i].x - prev.x, rawPoints[i].y - prev.y) > 1.5) {
      pts.push(rawPoints[i]);
    }
  }
  if (pts.length <= 3) return pts;

  // Split at the point farthest from pts[0] so closed circles/loops never collapse
  let farthestIdx = 1;
  let maxD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[0].x, pts[i].y - pts[0].y);
    if (d > maxD) {
      maxD = d;
      farthestIdx = i;
    }
  }

  const firstHalf = dpSimplifyOpen(pts.slice(0, farthestIdx + 1), tolerance);
  const secondHalf = dpSimplifyOpen(pts.slice(farthestIdx), tolerance);
  const combined = [...firstHalf.slice(0, -1), ...secondHalf];

  // Remove duplicate closing point if tail sits right on top of start
  if (combined.length > 3) {
    const first = combined[0];
    const last = combined[combined.length - 1];
    if (Math.hypot(last.x - first.x, last.y - first.y) < Math.max(tolerance * 1.5, 8)) {
      combined.pop();
    }
  }

  return combined;
}

export function detectClosestAspectRatio(width: number, height: number): string {
  const ratio = width / Math.max(1, height);
  const supported: Array<{ label: string; value: number }> = [
    { label: '1:1', value: 1 },
    { label: '4:3', value: 4 / 3 },
    { label: '3:2', value: 3 / 2 },
    { label: '16:9', value: 16 / 9 },
    { label: '21:9', value: 21 / 9 },
    { label: '3:4', value: 3 / 4 },
    { label: '2:3', value: 2 / 3 },
    { label: '9:16', value: 9 / 16 },
  ];
  let best = supported[0];
  let bestDiff = Infinity;
  for (const s of supported) {
    const diff = Math.abs(s.value - ratio);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return best.label;
}
