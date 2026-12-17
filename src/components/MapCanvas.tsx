import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Grid,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Square as StopIcon,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  AnnotationRegion,
  CanvasViewMode,
  ContinuityGuideLine,
  DEFAULT_TILE_BLEND_CONFIG,
  DrawTool,
  ExpansionSlot,
  ExtractedProp,
  GUIDE_KIND_META,
  GuideKind,
  InpaintPatch,
  InteractivePoint,
  LAYER_CONFIGS,
  LAYER_MAP,
  LayerId,
  MapTile,
  OverlapCompositeResult,
  Point,
  TileBlendConfig,
} from '../types/map';
import {
  anchorSideToChinese,
  buildFeatherGradientStops,
  getMapPixelBounds,
  getTileRect,
  simplifyFreehandPath,
  sortTilesRadially,
  TileMetrics,
  TileRect,
} from '../utils/tileGeometry';

interface MapCanvasProps {
  sampleImageUrl: string;
  tiles: Record<string, MapTile>;
  expansionSlots: ExpansionSlot[];
  metrics: TileMetrics;
  overlapX: number;
  overlapY: number;
  blendConfig?: TileBlendConfig;
  selectedCoordKey: string | null;
  queuedSlotKeys: string[];
  onSelectCoord: (key: string) => void;
  onToggleQueueSlot: (key: string) => void;
  onTriggerGenerateSlot: (col: number, row: number) => void;
  onCancelTileGeneration: (key: string) => void;
  onRemoveErrorTile: (key: string) => void;
  onManualImportTile: (col: number, row: number, file: File) => void;
  onImportCenterImage: (file: File) => void;
  onLoadSampleImage: () => void;
  // View controls synced with shortcuts
  viewMode: CanvasViewMode;
  onChangeViewMode: (mode: CanvasViewMode) => void;
  hideCards: boolean;
  onToggleHideCards: () => void;
  compositePreview: OverlapCompositeResult | null;
  resetFitCounter: number;
  // 2:1 Edge Continuity Guide
  isDrawingGuide: boolean;
  activeGuideKind: GuideKind;
  slotGuides: Record<string, ContinuityGuideLine[]>;
  onAddSlotGuide: (slotKey: string, guide: ContinuityGuideLine) => void;
  // Seam Inpaint Brush
  brushRadius: number;
  inpaintStrokes: Point[][];
  onAddInpaintStroke: (stroke: Point[]) => void;
  inpaintPatches: InpaintPatch[];
  // Annotation & Props
  activeTool: DrawTool;
  activeLayerId: LayerId;
  layerVisibility: Record<LayerId, boolean>;
  isolatedLayerId: LayerId | null;
  regions: AnnotationRegion[];
  points: InteractivePoint[];
  props: ExtractedProp[];
  selectedRegionId: string | null;
  selectedPointId: string | null;
  selectedPropId: string | null;
  onSelectRegion: (id: string | null) => void;
  onSelectPoint: (id: string | null) => void;
  onSelectProp: (id: string | null) => void;
  onCommitRegion: (shapeType: 'rect' | 'polygon' | 'freehand', points: Point[]) => void;
  onPlacePoint: (pt: Point) => void;
  onUpdateRegionPivotY: (regionId: string, pivotY: number) => void;
  onUpdatePropPivotY: (propId: string, pivotY: number) => void;
  // Polygon draft
  polygonDraft: Point[];
  onChangePolygonDraft: (pts: Point[]) => void;
  onClosePolygonDraft: () => void;
}

interface OverlapBandVisual {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  orientation: 'horizontal' | 'vertical';
  label: string;
}

const VIEW_MODES: Array<{ id: CanvasViewMode; label: string }> = [
  { id: 'full', label: '整图' },
  { id: 'ground', label: '地表' },
  { id: 'props', label: '物件' },
  { id: 'mask_black', label: '黑层' },
  { id: 'mask_white', label: '白层' },
];

function intersectsViewport(rect: TileRect, view: TileRect): boolean {
  return !(
    rect.x + rect.width < view.x ||
    rect.x > view.x + view.width ||
    rect.y + rect.height < view.y ||
    rect.y > view.y + view.height
  );
}

function getIntersection(a: TileRect, b: TileRect): TileRect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  sampleImageUrl,
  tiles,
  expansionSlots,
  metrics,
  overlapX,
  overlapY,
  blendConfig = DEFAULT_TILE_BLEND_CONFIG,
  selectedCoordKey,
  queuedSlotKeys,
  onSelectCoord,
  onToggleQueueSlot,
  onTriggerGenerateSlot,
  onCancelTileGeneration,
  onRemoveErrorTile,
  onManualImportTile,
  onImportCenterImage,
  onLoadSampleImage,
  viewMode,
  onChangeViewMode,
  hideCards,
  onToggleHideCards,
  compositePreview,
  resetFitCounter,
  isDrawingGuide,
  activeGuideKind,
  slotGuides,
  onAddSlotGuide,
  brushRadius,
  inpaintStrokes,
  onAddInpaintStroke,
  inpaintPatches,
  activeTool,
  activeLayerId,
  layerVisibility,
  isolatedLayerId,
  regions,
  points,
  props,
  selectedRegionId,
  selectedPointId,
  selectedPropId,
  onSelectRegion,
  onSelectPoint,
  onSelectProp,
  onCommitRegion,
  onPlacePoint,
  onUpdateRegionPivotY,
  onUpdatePropPivotY,
  polygonDraft,
  onChangePolygonDraft,
  onClosePolygonDraft,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);
  const manualBackfillInputRef = useRef<HTMLInputElement | null>(null);
  const manualBackfillTargetRef = useRef<{ col: number; row: number } | null>(null);

  const [zoom, setZoom] = useState(0.55);
  const [pan, setPan] = useState({ x: 120, y: 90 });
  const [containerSize, setContainerSize] = useState({ width: 1000, height: 700 });
  const [showOverlapBands, setShowOverlapBands] = useState(true);
  const [showIsoGrid, setShowIsoGrid] = useState(true);
  const [isoGridSize, setIsoGridSize] = useState(64);
  const [featherSeams, setFeatherSeams] = useState(true);
  const [hoveredSlotKey, setHoveredSlotKey] = useState<string | null>(null);
  const [isSpacePressed, setIsSpacePressed] = useState(false);

  // Refs to avoid stale closures in native non-passive wheel handler
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  // Panning + drag threshold ref (delays setPointerCapture until actual >5px drag so clicks on slots/buttons never get hijacked)
  const isPanningRef = useRef(false);
  const didPanDragRef = useRef(false);
  const panCandidateRef = useRef<{
    pointerId: number;
    mouseX: number;
    mouseY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const panStartRef = useRef({ mouseX: 0, mouseY: 0, panX: 0, panY: 0 });

  // Drawing states + mutable refs for zero dropped points on pointerup
  const [rectStart, setRectStart] = useState<Point | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [freehandDraft, setFreehandDraft] = useState<Point[]>([]);
  const freehandPointsRef = useRef<Point[]>([]);
  const isFreehandDrawingRef = useRef(false);

  // Live brush stroke / guide stroke draft
  const [liveBrushStroke, setLiveBrushStroke] = useState<Point[]>([]);
  const liveBrushRef = useRef<Point[]>([]);
  const isBrushDrawingRef = useRef(false);

  const [liveGuideStroke, setLiveGuideStroke] = useState<Point[]>([]);
  const liveGuideRef = useRef<Point[]>([]);
  const isGuideDrawingRef = useRef(false);

  // Dragging Bottom Pivot Y-Sort baseline
  const draggingPivotRef = useRef<{ kind: 'region' | 'prop'; id: string } | null>(null);

  const generatedTiles = useMemo(
    () =>
      sortTilesRadially(
        Object.values(tiles).filter((t) => t.status === 'generated' && t.imageDataUrl)
      ),
    [tiles]
  );

  const pendingOrErrorTiles = useMemo(
    () => Object.values(tiles).filter((t) => t.status === 'generating' || t.status === 'error'),
    [tiles]
  );

  const hasCenterTile = generatedTiles.length > 0;
  const hasCenterTileRef = useRef(hasCenterTile);
  hasCenterTileRef.current = hasCenterTile;

  // Track container dimensions for viewport culling
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const r = el.getBoundingClientRect();
      setContainerSize({ width: r.width, height: r.height });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasCenterTile]);

  // Native non-passive wheel listener (fixes Bug #1: passive wheel preventDefault error)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleNativeWheel = (e: WheelEvent) => {
      if (!hasCenterTileRef.current) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.91;
      const nextZoom = Math.min(3.5, Math.max(0.1, curZoom * zoomFactor));
      const scaleRatio = nextZoom / curZoom;

      setZoom(nextZoom);
      setPan({
        x: mouseX - (mouseX - curPan.x) * scaleRatio,
        y: mouseY - (mouseY - curPan.y) * scaleRatio,
      });
    };

    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeWheel);
  }, [hasCenterTile]);

  const fitViewportToMap = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const bounds = getMapPixelBounds(tiles, metrics);
    const tileCount = Object.values(tiles).filter((t) => t.status === 'generated' && t.imageDataUrl).length;
    // Ensure left (-1,0), right (1,0), top (0,-1), bottom (0,1) expansion slots are all visible in frame
    const padX =
      tileCount <= 1
        ? metrics.stepX + Math.round(metrics.tileWidth * 0.14)
        : Math.max(220, metrics.tileWidth * 0.55);
    const padY =
      tileCount <= 1
        ? metrics.stepY + Math.round(metrics.tileHeight * 0.14)
        : Math.max(180, metrics.tileHeight * 0.55);
    const totalW = bounds.width + padX * 2;
    const totalH = bounds.height + padY * 2;
    const nextZoom = Math.min(
      1.1,
      Math.max(0.14, Math.min(rect.width / totalW, rect.height / totalH))
    );
    const centerWorldX = bounds.originX + bounds.width / 2;
    const centerWorldY = bounds.originY + bounds.height / 2;
    setZoom(nextZoom);
    setPan({
      x: rect.width / 2 - centerWorldX * nextZoom,
      y: rect.height / 2 - centerWorldY * nextZoom,
    });
  }, [tiles, metrics]);

  const didAutoFitRef = useRef(false);
  useEffect(() => {
    if (hasCenterTile && !didAutoFitRef.current) {
      didAutoFitRef.current = true;
      fitViewportToMap();
    }
    if (!hasCenterTile) {
      didAutoFitRef.current = false;
    }
  }, [hasCenterTile, fitViewportToMap]);

  // Refit whenever user confirms replacing center image
  useEffect(() => {
    if (resetFitCounter > 0 && hasCenterTile) {
      fitViewportToMap();
    }
  }, [resetFitCounter, hasCenterTile, fitViewportToMap]);

  useEffect(() => {
    setRectStart(null);
    setFreehandDraft([]);
    freehandPointsRef.current = [];
    isFreehandDrawingRef.current = false;
    setLiveBrushStroke([]);
    liveBrushRef.current = [];
    isBrushDrawingRef.current = false;
  }, [activeTool]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
      ) {
        setIsSpacePressed(true);
      }
      if (e.key === 'Escape') {
        setRectStart(null);
        setFreehandDraft([]);
        freehandPointsRef.current = [];
        isFreehandDrawingRef.current = false;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setIsSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Viewport world bounds with margin for Viewport Culling
  const visibleWorldBounds = useMemo<TileRect>(() => {
    const pad = Math.max(metrics.tileWidth, metrics.tileHeight) * 0.6;
    return {
      x: -pan.x / zoom - pad,
      y: -pan.y / zoom - pad,
      width: containerSize.width / zoom + pad * 2,
      height: containerSize.height / zoom + pad * 2,
    };
  }, [pan.x, pan.y, zoom, containerSize.width, containerSize.height, metrics.tileWidth, metrics.tileHeight]);

  // Precompute multi-edge CSS feathering mask for each tile based on earlier radially-rendered neighbors
  const tileRenderDescriptors = useMemo(() => {
    const drawnRects: TileRect[] = [];
    return generatedTiles.map((tile) => {
      const rect = getTileRect(tile.col, tile.row, metrics);
      let leftPct = 0;
      let rightPct = 0;
      let topPct = 0;
      let bottomPct = 0;

      for (const prevRect of drawnRects) {
        const inter = getIntersection(rect, prevRect);
        if (!inter) continue;
        const touchesLeft = inter.x === rect.x && inter.height >= rect.height * 0.45;
        const touchesRight =
          inter.x + inter.width === rect.x + rect.width && inter.height >= rect.height * 0.45;
        const touchesTop = inter.y === rect.y && inter.width >= rect.width * 0.45;
        const touchesBottom =
          inter.y + inter.height === rect.y + rect.height && inter.width >= rect.width * 0.45;

        if (touchesLeft) leftPct = Math.max(leftPct, (inter.width / rect.width) * 100);
        if (touchesRight) rightPct = Math.max(rightPct, (inter.width / rect.width) * 100);
        if (touchesTop) topPct = Math.max(topPct, (inter.height / rect.height) * 100);
        if (touchesBottom) bottomPct = Math.max(bottomPct, (inter.height / rect.height) * 100);
      }

      drawnRects.push(rect);

      const featherStops = buildFeatherGradientStops(
        blendConfig.featherCurve,
        blendConfig.overlapProtectRatio
      );
      const formatCssGradient = (dir: string, pct: number) => {
        const stopTokens = featherStops.map(
          (s) => `rgba(0,0,0,${s.alpha.toFixed(3)}) ${(s.offset * pct).toFixed(2)}%`
        );
        stopTokens.push('rgba(0,0,0,1) 100%');
        return `linear-gradient(${dir}, ${stopTokens.join(', ')})`;
      };

      const gradients: string[] = [];
      if (blendConfig.featherEnabled) {
        if (leftPct > 0) gradients.push(formatCssGradient('to right', leftPct));
        if (rightPct > 0) gradients.push(formatCssGradient('to left', rightPct));
        if (topPct > 0) gradients.push(formatCssGradient('to bottom', topPct));
        if (bottomPct > 0) gradients.push(formatCssGradient('to top', bottomPct));
      }

      const isVisible = intersectsViewport(rect, visibleWorldBounds);
      return { tile, rect, gradients, isVisible };
    });
  }, [
    generatedTiles,
    metrics,
    visibleWorldBounds,
    blendConfig.featherEnabled,
    blendConfig.featherCurve,
    blendConfig.overlapProtectRatio,
  ]);

  const visibleSlots = useMemo(
    () =>
      expansionSlots.filter((slot) =>
        intersectsViewport(getTileRect(slot.col, slot.row, metrics), visibleWorldBounds)
      ),
    [expansionSlots, metrics, visibleWorldBounds]
  );

  // Real-time overlap bands between visible generated tiles & active expansion slot
  const overlapBands = useMemo<OverlapBandVisual[]>(() => {
    const bands: OverlapBandVisual[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < tileRenderDescriptors.length; i++) {
      const a = tileRenderDescriptors[i];
      if (!a.isVisible) continue;
      for (let j = i + 1; j < tileRenderDescriptors.length; j++) {
        const b = tileRenderDescriptors[j];
        const inter = getIntersection(a.rect, b.rect);
        if (!inter) continue;
        const id = `ov-${a.tile.key}-${b.tile.key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const isHoriz = inter.height >= inter.width;
        bands.push({
          id,
          x: inter.x,
          y: inter.y,
          width: inter.width,
          height: inter.height,
          orientation: isHoriz ? 'horizontal' : 'vertical',
          label: isHoriz
            ? `左右重叠 ${overlapX}% · ${inter.width}px`
            : `上下重叠 ${overlapY}% · ${inter.height}px`,
        });
      }
    }

    const activeSlotKey = hoveredSlotKey || selectedCoordKey;
    const activeSlot = expansionSlots.find((s) => s.key === activeSlotKey);
    if (activeSlot) {
      const targetRect = getTileRect(activeSlot.col, activeSlot.row, metrics);
      for (const anchor of activeSlot.neighbors) {
        const neighbor = tiles[anchor.fromTileKey];
        if (!neighbor) continue;
        const inter = getIntersection(targetRect, getTileRect(neighbor.col, neighbor.row, metrics));
        if (!inter) continue;
        const isHoriz = inter.height >= inter.width;
        bands.push({
          id: `slot-${activeSlot.key}-${anchor.fromTileKey}`,
          x: inter.x,
          y: inter.y,
          width: inter.width,
          height: inter.height,
          orientation: isHoriz ? 'horizontal' : 'vertical',
          label: `裁剪参考 ${inter.width}×${inter.height}px`,
        });
      }
    }

    return bands;
  }, [tileRenderDescriptors, overlapX, overlapY, hoveredSlotKey, selectedCoordKey, expansionSlots, tiles, metrics]);

  const screenToWorld = (clientX: number, clientY: number): Point => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const bounds = el.getBoundingClientRect();
    return {
      x: (clientX - bounds.left - pan.x) / zoom,
      y: (clientY - bounds.top - pan.y) / zoom,
    };
  };

  const isDrawingTool =
    activeTool === 'rect' ||
    activeTool === 'polygon' ||
    activeTool === 'freehand' ||
    activeTool === 'point' ||
    activeTool === 'inpaint';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasCenterTile) return;

    // 2:1 Edge Continuity Guide drawing inside currently selected slot
    if (isDrawingGuide && selectedCoordKey && e.button === 0 && !isSpacePressed) {
      const [col, row] = selectedCoordKey.split(',').map(Number);
      const slotRect = getTileRect(col, row, metrics);
      const worldPt = screenToWorld(e.clientX, e.clientY);
      const localPt = {
        x: Math.min(slotRect.width, Math.max(0, worldPt.x - slotRect.x)),
        y: Math.min(slotRect.height, Math.max(0, worldPt.y - slotRect.y)),
      };
      isGuideDrawingRef.current = true;
      liveGuideRef.current = [localPt];
      setLiveGuideStroke([localPt]);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    // Middle click or Space+Left or Pan tool
    if (e.button === 1 || (e.button === 0 && (isSpacePressed || activeTool === 'pan'))) {
      // Never intercept clicks starting on interactive child controls (e.g. slot 扩图/重试/手动回填 buttons)
      const targetEl = e.target as HTMLElement | null;
      if (
        e.button === 0 &&
        !isSpacePressed &&
        targetEl?.closest('button, input, textarea, select, [data-no-pan="true"]')
      ) {
        return;
      }

      didPanDragRef.current = false;
      if (e.button === 1 || isSpacePressed) {
        isPanningRef.current = true;
        panCandidateRef.current = null;
        panStartRef.current = {
          mouseX: e.clientX,
          mouseY: e.clientY,
          panX: pan.x,
          panY: pan.y,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } else {
        // Delay setPointerCapture until drag exceeds 5px so child slot/tile click events fire reliably
        panCandidateRef.current = {
          pointerId: e.pointerId,
          mouseX: e.clientX,
          mouseY: e.clientY,
          panX: pan.x,
          panY: pan.y,
        };
      }
      return;
    }

    if (e.button !== 0) return;

    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (activeTool === 'rect') {
      if (!rectStart) {
        setRectStart(worldPt);
      } else {
        const minX = Math.min(rectStart.x, worldPt.x);
        const maxX = Math.max(rectStart.x, worldPt.x);
        const minY = Math.min(rectStart.y, worldPt.y);
        const maxY = Math.max(rectStart.y, worldPt.y);
        if (maxX - minX > 4 && maxY - minY > 4) {
          onCommitRegion('rect', [
            { x: minX, y: minY },
            { x: maxX, y: minY },
            { x: maxX, y: maxY },
            { x: minX, y: maxY },
          ]);
        }
        setRectStart(null);
      }
      return;
    }

    if (activeTool === 'polygon') {
      if (polygonDraft.length >= 3) {
        const first = polygonDraft[0];
        const distScreen = Math.hypot(worldPt.x - first.x, worldPt.y - first.y) * zoom;
        if (distScreen < 14) {
          onClosePolygonDraft();
          return;
        }
      }
      onChangePolygonDraft([...polygonDraft, worldPt]);
      return;
    }

    if (activeTool === 'freehand') {
      isFreehandDrawingRef.current = true;
      freehandPointsRef.current = [worldPt];
      setFreehandDraft([worldPt]);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (activeTool === 'point') {
      onPlacePoint(worldPt);
      return;
    }

    if (activeTool === 'inpaint') {
      isBrushDrawingRef.current = true;
      liveBrushRef.current = [worldPt];
      setLiveBrushStroke([worldPt]);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (activeTool === 'select') {
      onSelectRegion(null);
      onSelectPoint(null);
      onSelectProp(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasCenterTile) return;

    if (draggingPivotRef.current) {
      const worldPt = screenToWorld(e.clientX, e.clientY);
      if (draggingPivotRef.current.kind === 'region') {
        onUpdateRegionPivotY(draggingPivotRef.current.id, Math.round(worldPt.y));
      } else {
        onUpdatePropPivotY(draggingPivotRef.current.id, Math.round(worldPt.y));
      }
      return;
    }

    if (isGuideDrawingRef.current && selectedCoordKey) {
      const [col, row] = selectedCoordKey.split(',').map(Number);
      const slotRect = getTileRect(col, row, metrics);
      const worldPt = screenToWorld(e.clientX, e.clientY);
      const localPt = {
        x: Math.min(slotRect.width, Math.max(0, worldPt.x - slotRect.x)),
        y: Math.min(slotRect.height, Math.max(0, worldPt.y - slotRect.y)),
      };
      const prev = liveGuideRef.current;
      const last = prev[prev.length - 1];
      if (!last || Math.hypot(localPt.x - last.x, localPt.y - last.y) > 5 / zoom) {
        const next = [...prev, localPt];
        liveGuideRef.current = next;
        setLiveGuideStroke(next);
      }
      return;
    }

    if (!isPanningRef.current && panCandidateRef.current) {
      const cand = panCandidateRef.current;
      const dx = e.clientX - cand.mouseX;
      const dy = e.clientY - cand.mouseY;
      if (Math.hypot(dx, dy) > 5) {
        isPanningRef.current = true;
        didPanDragRef.current = true;
        panStartRef.current = {
          mouseX: cand.mouseX,
          mouseY: cand.mouseY,
          panX: cand.panX,
          panY: cand.panY,
        };
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(cand.pointerId);
        } catch {
          // ignore
        }
        setPan({
          x: cand.panX + dx,
          y: cand.panY + dy,
        });
      }
      return;
    }

    if (isPanningRef.current) {
      const dx = e.clientX - panStartRef.current.mouseX;
      const dy = e.clientY - panStartRef.current.mouseY;
      if (Math.hypot(dx, dy) > 5) {
        didPanDragRef.current = true;
      }
      setPan({
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
      });
      return;
    }

    const worldPt = screenToWorld(e.clientX, e.clientY);
    setCursorWorld(worldPt);

    if (activeTool === 'freehand' && isFreehandDrawingRef.current) {
      const prev = freehandPointsRef.current;
      const last = prev[prev.length - 1];
      if (!last || Math.hypot(worldPt.x - last.x, worldPt.y - last.y) > 3.5 / zoom) {
        const next = [...prev, worldPt];
        freehandPointsRef.current = next;
        setFreehandDraft(next);
      }
      return;
    }

    if (activeTool === 'inpaint' && isBrushDrawingRef.current) {
      const prev = liveBrushRef.current;
      const last = prev[prev.length - 1];
      if (!last || Math.hypot(worldPt.x - last.x, worldPt.y - last.y) > 4 / zoom) {
        const next = [...prev, worldPt];
        liveBrushRef.current = next;
        setLiveBrushStroke(next);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPivotRef.current) {
      draggingPivotRef.current = null;
      return;
    }

    if (isGuideDrawingRef.current && selectedCoordKey) {
      isGuideDrawingRef.current = false;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (liveGuideRef.current.length >= 2) {
        onAddSlotGuide(selectedCoordKey, {
          id: `guide_${Date.now()}`,
          kind: activeGuideKind,
          points: liveGuideRef.current,
        });
      }
      liveGuideRef.current = [];
      setLiveGuideStroke([]);
      return;
    }

    if (panCandidateRef.current && !isPanningRef.current) {
      panCandidateRef.current = null;
      return;
    }

    if (isPanningRef.current) {
      isPanningRef.current = false;
      panCandidateRef.current = null;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      // Keep didPanDragRef true until after the synchronous click phase
      window.setTimeout(() => {
        didPanDragRef.current = false;
      }, 60);
      return;
    }

    if (activeTool === 'freehand' && isFreehandDrawingRef.current) {
      isFreehandDrawingRef.current = false;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const endWorldPt = screenToWorld(e.clientX, e.clientY);
      const allPts = [...freehandPointsRef.current, endWorldPt];
      if (allPts.length >= 4) {
        const simplified = simplifyFreehandPath(allPts, Math.max(4, 6 / zoom));
        if (simplified.length >= 3) {
          onCommitRegion('freehand', simplified);
        }
      }
      freehandPointsRef.current = [];
      setFreehandDraft([]);
      return;
    }

    if (activeTool === 'inpaint' && isBrushDrawingRef.current) {
      isBrushDrawingRef.current = false;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const endPt = screenToWorld(e.clientX, e.clientY);
      const stroke = [...liveBrushRef.current, endPt];
      if (stroke.length >= 1) {
        onAddInpaintStroke(stroke);
      }
      liveBrushRef.current = [];
      setLiveBrushStroke([]);
    }
  };

  const handleDoubleClick = () => {
    if (activeTool === 'polygon' && polygonDraft.length >= 3) {
      onClosePolygonDraft();
    }
  };

  const cursorClass = isSpacePressed
    ? 'cursor-grab active:cursor-grabbing'
    : isDrawingGuide
      ? 'cursor-crosshair'
      : activeTool === 'pan'
        ? 'cursor-grab active:cursor-grabbing'
        : isDrawingTool
          ? 'cursor-crosshair'
          : 'cursor-default';

  const activeLayerMeta = LAYER_MAP[activeLayerId];
  const selectedRegionObj = regions.find((r) => r.id === selectedRegionId) ?? null;
  const selectedPropObj = props.find((p) => p.id === selectedPropId) ?? null;

  // Empty Onboarding State
  if (!hasCenterTile) {
    return (
      <main className="flex-1 relative overflow-hidden bg-[#0B0F17] flex items-center justify-center p-8">
        <input
          ref={emptyFileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportCenterImage(f);
            e.target.value = '';
          }}
          className="hidden"
        />

        <div className="max-w-xl w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-semibold text-slate-100">
              导入中心主图 (0, 0)，开启 2:1 等距无限扩图
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              支持 4/8/12 分精细扩图与动态向外无限生长，内置五图层标注、独立物件剥离、跨缝重绘刷及 Unity UUID 非破坏性增量导入脚本。
            </p>
          </div>

          <div className="relative rounded-lg overflow-hidden border border-slate-800 bg-[#0B0F17] aspect-video">
            <img
              src={sampleImageUrl}
              alt="《尘劫》外门古风庭院 2:1 等距示例主图"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3.5">
              <div className="text-xs font-medium text-slate-100">
                内置示例：《尘劫》外门古风庭院
              </div>
              <div className="text-[11px] text-slate-300 font-mono-tabular">
                2:1 轴测等距视角 · 可直接体验 4/8/12 分扩图、物件剥离与五层标注
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => emptyFileInputRef.current?.click()}
              className="flex-1 h-10 px-4 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" />
              <span>导入本地主图 (0, 0)</span>
            </button>
            <button
              type="button"
              onClick={onLoadSampleImage}
              className="h-10 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>载入示例主图</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const isoW = isoGridSize * zoom;
  const isoH = (isoGridSize / 2) * zoom;

  return (
    <main
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      className={`flex-1 relative overflow-hidden bg-[#0B0F17] select-none ${cursorClass}`}
    >
      <input
        ref={manualBackfillInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const target = manualBackfillTargetRef.current;
          if (f && target) {
            onManualImportTile(target.col, target.row, f);
          }
          manualBackfillTargetRef.current = null;
          e.target.value = '';
        }}
        className="hidden"
      />
      {/* Adjustable 2:1 Isometric Diamond Guide Grid */}
      {showIsoGrid && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none opacity-[0.22] z-35">
          <defs>
            <pattern
              id="iso-2to1-bg"
              width={isoW}
              height={isoH}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${((pan.x % isoW) + isoW) % isoW}, ${((pan.y % isoH) + isoH) % isoH})`}
            >
              <path
                d={`M 0 ${isoH / 2} L ${isoW / 2} 0 L ${isoW} ${isoH / 2} L ${isoW / 2} ${isoH} Z`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#iso-2to1-bg)" />
        </svg>
      )}

      {/* World Coordinate Transform Layer */}
      <div
        className="absolute top-0 left-0 will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {/* 1. Generated Tiles (Viewport Culled + Radially Ordered + Multi-Edge Feathering) */}
        {tileRenderDescriptors.map(({ tile, rect, gradients, isVisible }) => {
          if (!isVisible) return null;
          const isSelected = selectedCoordKey === tile.key;
          const useMask = featherSeams && gradients.length > 0;
          const maskStyle: React.CSSProperties | undefined = useMask
            ? {
                WebkitMaskImage: gradients.join(', '),
                maskImage: gradients.join(', '),
                WebkitMaskComposite: gradients.length > 1 ? 'source-in' : undefined,
                maskComposite: gradients.length > 1 ? 'intersect' : undefined,
              }
            : undefined;

          return (
            <div
              key={tile.key}
              onClick={(e) => {
                if (didPanDragRef.current) return;
                if (activeTool === 'pan' || activeTool === 'select') {
                  e.stopPropagation();
                  onSelectCoord(tile.key);
                }
              }}
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                opacity: viewMode === 'props' ? 0.22 : 1,
              }}
              className={`absolute ${
                isSelected && !hideCards
                  ? 'ring-2 ring-teal-400 z-10'
                  : hideCards
                    ? ''
                    : 'ring-1 ring-slate-700/50'
              }`}
            >
              <img
                src={tile.imageDataUrl}
                alt={`地图分块 (${tile.col}, ${tile.row})`}
                referrerPolicy="no-referrer"
                draggable={false}
                className="w-full h-full object-cover pointer-events-none block"
                style={maskStyle}
              />

              {!hideCards && (
                <div
                  className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/75 text-[12px] font-mono-tabular text-slate-200 pointer-events-none"
                  style={{
                    transform: `scale(${Math.min(1.6, 1 / Math.max(0.45, zoom))})`,
                    transformOrigin: 'top left',
                  }}
                >
                  ({tile.col}, {tile.row})
                  {tile.col === 0 && tile.row === 0 ? ' 主图' : ''}
                  {tile.candidates?.length > 1 ? ` · ${tile.candidates.length}版` : ''}
                </div>
              )}
            </div>
          );
        })}

        {/* 2. Seam Inpaint Patches Overlay */}
        {inpaintPatches.map((patch) => (
          <img
            key={patch.id}
            src={patch.imageDataUrl}
            alt="跨缝修补贴片"
            referrerPolicy="no-referrer"
            draggable={false}
            style={{
              left: patch.x,
              top: patch.y,
              width: patch.width,
              height: patch.height,
              opacity: viewMode === 'props' ? 0.22 : 1,
            }}
            className="absolute pointer-events-none z-12"
          />
        ))}

        {/* 3. Extracted Transparent Props (shown in Full & Props views, hidden in Ground view) */}
        {viewMode !== 'ground' &&
          props.map((prop) => {
            const isSelected = selectedPropId === prop.id;
            return (
              <div
                key={prop.id}
                onClick={(e) => {
                  if (activeTool === 'select' || viewMode === 'props') {
                    e.stopPropagation();
                    onSelectProp(prop.id);
                  }
                }}
                style={{
                  left: prop.x,
                  top: prop.y,
                  width: prop.width,
                  height: prop.height,
                }}
                className={`absolute z-18 ${
                  activeTool === 'select' || viewMode === 'props' ? 'cursor-pointer' : 'pointer-events-none'
                } ${
                  isSelected
                    ? 'ring-2 ring-amber-400'
                    : viewMode === 'props'
                      ? 'ring-1 ring-amber-400/50'
                      : ''
                }`}
              >
                <img
                  src={prop.imageDataUrl}
                  alt={prop.name}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none"
                />
              </div>
            );
          })}

        {/* 4. Black / White Mask Preview Layer (when viewMode is mask_black or mask_white) */}
        {(viewMode === 'mask_black' || viewMode === 'mask_white') &&
          selectedCoordKey &&
          compositePreview &&
          (() => {
            const [col, row] = selectedCoordKey.split(',').map(Number);
            const rect = getTileRect(col, row, metrics);
            return (
              <div
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                }}
                className="absolute z-22 pointer-events-none ring-2 ring-amber-400/80"
              >
                <img
                  src={compositePreview.maskDataUrl}
                  alt="蒙版图层预览"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  style={{
                    opacity: 0.78,
                    filter: viewMode === 'mask_black' ? 'invert(1)' : 'none',
                  }}
                />
                <div
                  className="absolute top-3 left-3 px-2.5 py-1 rounded bg-slate-950/90 border border-amber-400/50 text-xs text-amber-200 font-medium"
                  style={{
                    transform: `scale(${Math.min(1.5, 1 / Math.max(0.45, zoom))})`,
                    transformOrigin: 'top left',
                  }}
                >
                  {compositePreview.expansionLabel} ·{' '}
                  {viewMode === 'mask_black' ? '黑层反转预览' : compositePreview.maskLegend}
                </div>
              </div>
            );
          })()}

        {/* 5. Generating / Error Placeholder Tiles */}
        {pendingOrErrorTiles.map((tile) => {
          const rect = getTileRect(tile.col, tile.row, metrics);
          const isSelected = selectedCoordKey === tile.key;
          return (
            <div
              key={tile.key}
              onClick={(e) => {
                if (didPanDragRef.current) return;
                e.stopPropagation();
                onSelectCoord(tile.key);
              }}
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
              }}
              className={`absolute flex flex-col items-center justify-center p-4 text-center z-20 ${
                tile.status === 'generating'
                  ? 'bg-slate-900/90 border-2 border-dashed border-teal-400/80'
                  : 'bg-red-950/85 border-2 border-red-500/70'
              } ${isSelected ? 'ring-2 ring-white/60' : ''}`}
            >
              {tile.status === 'generating' ? (
                <div
                  className="flex flex-col items-center gap-2.5"
                  style={{ transform: `scale(${Math.min(1.7, 1 / Math.max(0.42, zoom))})` }}
                >
                  <Loader2 className="w-7 h-7 text-teal-400 animate-spin" />
                  <div className="text-sm font-semibold text-slate-100">
                    正在扩图 ({tile.col}, {tile.row})
                  </div>
                  <div className="text-xs text-teal-200/90 max-w-[240px]">
                    {tile.progressText || '裁剪重叠边缘并提交生图任务...'}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelTileGeneration(tile.key);
                    }}
                    className="mt-1 px-3 py-1 rounded bg-red-500/85 hover:bg-red-500 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <StopIcon className="w-3 h-3" />
                    <span>取消生成</span>
                  </button>
                </div>
              ) : (
                <div
                  className="flex flex-col items-center gap-2.5 max-w-[280px]"
                  style={{ transform: `scale(${Math.min(1.5, 1 / Math.max(0.45, zoom))})` }}
                >
                  <AlertCircle className="w-6 h-6 text-red-400" />
                  <div className="text-sm font-semibold text-red-200">
                    区块 ({tile.col}, {tile.row}) 失败
                  </div>
                  <p className="text-xs text-red-200/85 leading-relaxed line-clamp-3">
                    {tile.errorMessage || '生图请求失败'}
                  </p>
                  <div className="flex items-center flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTriggerGenerateSlot(tile.col, tile.row);
                      }}
                      className="px-3 py-1 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>重试</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        manualBackfillTargetRef.current = { col: tile.col, row: tile.row };
                        manualBackfillInputRef.current?.click();
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-teal-300" />
                      <span>手动回填</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveErrorTile(tile.key);
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>移除</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* 6. Dynamic Frontier Expansion Slots (Hidden when hideCards=true or drawing tools active) */}
        {!hideCards &&
          !isDrawingTool &&
          visibleSlots.map((slot) => {
            const rect = getTileRect(slot.col, slot.row, metrics);
            const isSelected = selectedCoordKey === slot.key;
            const isHovered = hoveredSlotKey === slot.key;
            const queueIndex = queuedSlotKeys.indexOf(slot.key);
            const isQueued = queueIndex >= 0;
            const guides = slotGuides[slot.key] ?? [];

            const anchorSummary = slot.neighbors
              .slice(0, 2)
              .map((n) => anchorSideToChinese(n.side))
              .join(' + ');

            return (
              <div
                key={slot.key}
                onMouseEnter={() => setHoveredSlotKey(slot.key)}
                onMouseLeave={() => setHoveredSlotKey((prev) => (prev === slot.key ? null : prev))}
                onClick={(e) => {
                  if (didPanDragRef.current || isDrawingGuide) return;
                  e.stopPropagation();
                  if (e.shiftKey) {
                    onToggleQueueSlot(slot.key);
                  } else {
                    onSelectCoord(slot.key);
                  }
                }}
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                }}
                className={`absolute flex flex-col items-center justify-center transition-colors cursor-pointer ${
                  isQueued
                    ? 'bg-amber-500/10 border-2 border-dashed border-amber-400 z-16'
                    : isSelected
                      ? 'bg-teal-950/35 border-2 border-dashed border-teal-400 z-16'
                      : isHovered
                        ? 'bg-slate-800/35 border-2 border-dashed border-teal-500/70 z-16'
                        : 'bg-slate-900/20 border border-dashed border-slate-700/75 hover:border-teal-500/60 z-14'
                }`}
              >
                {/* 2:1 Edge Continuity Guides inside this slot */}
                {(guides.length > 0 || (isSelected && liveGuideStroke.length > 1)) && (
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    viewBox={`0 0 ${rect.width} ${rect.height}`}
                  >
                    {guides.map((g) => (
                      <polyline
                        key={g.id}
                        points={g.points.map((p) => `${p.x},${p.y}`).join(' ')}
                        fill="none"
                        stroke={GUIDE_KIND_META[g.kind].strokeColor}
                        strokeWidth={10}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeOpacity={0.75}
                      />
                    ))}
                    {isSelected && liveGuideStroke.length > 1 && (
                      <polyline
                        points={liveGuideStroke.map((p) => `${p.x},${p.y}`).join(' ')}
                        fill="none"
                        stroke={GUIDE_KIND_META[activeGuideKind].strokeColor}
                        strokeWidth={10}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeOpacity={0.85}
                      />
                    )}
                  </svg>
                )}

                <div
                  className="flex flex-col items-center gap-1.5 text-center px-3"
                  style={{ transform: `scale(${Math.min(1.5, 1 / Math.max(0.45, zoom))})` }}
                >
                  <div className="text-xs font-mono-tabular text-slate-200">
                    ({slot.col}, {slot.row}) · {slot.expansionLabel}
                    {isQueued ? ` · 队列 #${queueIndex + 1}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    保留锚点: {anchorSummary} ({slot.neighbors.length}邻)
                  </div>
                  {!isDrawingGuide && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCoord(slot.key);
                        onTriggerGenerateSlot(slot.col, slot.row);
                      }}
                      className="mt-0.5 px-3 py-1 rounded-md bg-teal-500/90 hover:bg-teal-400 text-slate-950 text-xs font-semibold flex items-center gap-1 shadow-sm transition-colors cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>扩图</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

        {/* 7. Real-Time Overlap Pixel Band Visual Guides */}
        {showOverlapBands &&
          !hideCards &&
          overlapBands.map((band) => (
            <div
              key={band.id}
              style={{
                left: band.x,
                top: band.y,
                width: band.width,
                height: band.height,
                backgroundImage:
                  'repeating-linear-gradient(45deg, rgba(20, 184, 166, 0.20) 0px, rgba(20, 184, 166, 0.20) 8px, rgba(15, 23, 42, 0.10) 8px, rgba(15, 23, 42, 0.10) 16px)',
              }}
              className="absolute border border-teal-400/70 pointer-events-none z-25 flex items-center justify-center overflow-hidden"
            >
              <span
                className="px-1.5 py-0.5 rounded bg-slate-950/85 text-teal-200 text-[10px] font-mono-tabular whitespace-nowrap"
                style={{
                  transform: `scale(${Math.min(1.4, 1 / Math.max(0.45, zoom))})${
                    band.orientation === 'horizontal' && band.width < 150 ? ' rotate(-90deg)' : ''
                  }`,
                }}
              >
                {band.label}
              </span>
            </div>
          ))}

        {/* 8. Five-Layer SVG Annotation, Waypoints, PivotY Baseline & Seam Brush Overlay */}
        <svg
          className="absolute top-0 left-0 overflow-visible z-30"
          width={1}
          height={1}
          style={{ pointerEvents: 'none' }}
        >
          <defs>
            {LAYER_CONFIGS.map((layer) => (
              <pattern
                key={`hatch-${layer.id}`}
                id={`hatch-${layer.id}`}
                width={14 / Math.max(0.3, zoom)}
                height={14 / Math.max(0.3, zoom)}
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2={14 / Math.max(0.3, zoom)}
                  stroke={layer.strokeColor}
                  strokeOpacity="0.26"
                  strokeWidth={2 / Math.max(0.3, zoom)}
                />
              </pattern>
            ))}
          </defs>

          {/* Committed Regions with independent element hit-testing (fixes Bug #3) */}
          {regions.map((region) => {
            if (!layerVisibility[region.layerId]) return null;
            const layer = LAYER_MAP[region.layerId];
            const isSelected = selectedRegionId === region.id;
            const isDimmed = isolatedLayerId !== null && isolatedLayerId !== region.layerId;
            const pointsAttr = region.points.map((p) => `${p.x},${p.y}`).join(' ');
            const strokeW = (isSelected ? 3 : 2) / Math.max(0.25, zoom);

            return (
              <g
                key={region.id}
                opacity={isDimmed ? 0.16 : 1}
                style={{
                  pointerEvents: activeTool === 'select' ? 'all' : 'none',
                  cursor: activeTool === 'select' ? 'pointer' : 'default',
                }}
                onClick={(e) => {
                  if (activeTool === 'select') {
                    e.stopPropagation();
                    onSelectRegion(region.id);
                  }
                }}
              >
                <polygon
                  points={pointsAttr}
                  fill={layer.fillColor}
                  stroke={isSelected ? '#FFFFFF' : layer.strokeColor}
                  strokeWidth={strokeW}
                  strokeLinejoin="round"
                />
                <polygon
                  points={pointsAttr}
                  fill={`url(#hatch-${layer.id})`}
                  stroke="none"
                  pointerEvents="none"
                />

                {isSelected &&
                  region.points.map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={4.5 / Math.max(0.25, zoom)}
                      fill="#0B0F17"
                      stroke={layer.strokeColor}
                      strokeWidth={2 / Math.max(0.25, zoom)}
                    />
                  ))}
              </g>
            );
          })}

          {/* Interactive Waypoints (Triggers Layer) */}
          {layerVisibility.triggers &&
            points.map((pt) => {
              const isSelected = selectedPointId === pt.id;
              const isDimmed = isolatedLayerId !== null && isolatedLayerId !== 'triggers';
              const r = (isSelected ? 9 : 7) / Math.max(0.3, zoom);
              return (
                <g
                  key={pt.id}
                  opacity={isDimmed ? 0.2 : 1}
                  style={{
                    pointerEvents: activeTool === 'select' ? 'all' : 'none',
                    cursor: activeTool === 'select' ? 'pointer' : 'default',
                  }}
                  onClick={(e) => {
                    if (activeTool === 'select') {
                      e.stopPropagation();
                      onSelectPoint(pt.id);
                    }
                  }}
                >
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={r}
                    fill="#10B981"
                    stroke={isSelected ? '#FFFFFF' : '#064E3B'}
                    strokeWidth={2.5 / Math.max(0.3, zoom)}
                  />
                  <text
                    x={pt.x + r * 1.4}
                    y={pt.y + r * 0.4}
                    fill="#ECFDF5"
                    fontSize={12 / Math.max(0.35, zoom)}
                    fontFamily="JetBrains Mono, monospace"
                    style={{ paintOrder: 'stroke', stroke: '#0B0F17', strokeWidth: 3 / zoom }}
                  >
                    {pt.tag || pt.name}
                  </text>
                </g>
              );
            })}

          {/* Y-Sort Bottom Pivot (pivotY) Calibration Line for Selected Region or Extracted Prop */}
          {selectedRegionObj &&
            typeof selectedRegionObj.pivotY === 'number' &&
            (selectedRegionObj.layerId === 'occlusion' ||
              selectedRegionObj.layerId === 'topmost') &&
            (() => {
              const xs = selectedRegionObj.points.map((p) => p.x);
              const x1 = Math.min(...xs) - 24;
              const x2 = Math.max(...xs) + 24;
              const py = selectedRegionObj.pivotY!;
              return (
                <g
                  style={{ pointerEvents: 'all', cursor: 'ns-resize' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingPivotRef.current = { kind: 'region', id: selectedRegionObj.id };
                  }}
                >
                  <line
                    x1={x1}
                    y1={py}
                    x2={x2}
                    y2={py}
                    stroke="#FBBF24"
                    strokeWidth={2.5 / Math.max(0.3, zoom)}
                    strokeDasharray={`${8 / zoom} ${4 / zoom}`}
                  />
                  <circle
                    cx={(x1 + x2) / 2}
                    cy={py}
                    r={6 / Math.max(0.3, zoom)}
                    fill="#FBBF24"
                    stroke="#0B0F17"
                    strokeWidth={2 / Math.max(0.3, zoom)}
                  />
                </g>
              );
            })()}

          {selectedPropObj &&
            (() => {
              const x1 = selectedPropObj.x - 24;
              const x2 = selectedPropObj.x + selectedPropObj.width + 24;
              const py = selectedPropObj.pivotY;
              return (
                <g
                  style={{ pointerEvents: 'all', cursor: 'ns-resize' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingPivotRef.current = { kind: 'prop', id: selectedPropObj.id };
                  }}
                >
                  <line
                    x1={x1}
                    y1={py}
                    x2={x2}
                    y2={py}
                    stroke="#FBBF24"
                    strokeWidth={2.5 / Math.max(0.3, zoom)}
                    strokeDasharray={`${8 / zoom} ${4 / zoom}`}
                  />
                  <circle
                    cx={(x1 + x2) / 2}
                    cy={py}
                    r={6 / Math.max(0.3, zoom)}
                    fill="#FBBF24"
                    stroke="#0B0F17"
                    strokeWidth={2 / Math.max(0.3, zoom)}
                  />
                </g>
              );
            })()}

          {/* Seam Inpaint Brush Strokes (Committed + Live) */}
          {[...inpaintStrokes, ...(liveBrushStroke.length > 0 ? [liveBrushStroke] : [])].map(
            (stroke, idx) => (
              <polyline
                key={`inpaint-${idx}`}
                points={stroke.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={viewMode === 'mask_white' ? '#FFFFFF' : '#F43F5E'}
                strokeOpacity={viewMode === 'mask_white' ? 0.85 : 0.45}
                strokeWidth={brushRadius * 2}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )
          )}

          {/* Live Draft: Rectangle */}
          {activeTool === 'rect' && rectStart && cursorWorld && (
            <g pointerEvents="none">
              <rect
                x={Math.min(rectStart.x, cursorWorld.x)}
                y={Math.min(rectStart.y, cursorWorld.y)}
                width={Math.abs(cursorWorld.x - rectStart.x)}
                height={Math.abs(cursorWorld.y - rectStart.y)}
                fill={activeLayerMeta.fillColor}
                stroke={activeLayerMeta.strokeColor}
                strokeWidth={2 / Math.max(0.25, zoom)}
                strokeDasharray={`${6 / zoom} ${4 / zoom}`}
              />
            </g>
          )}

          {/* Live Draft: Polygon */}
          {activeTool === 'polygon' && polygonDraft.length > 0 && (
            <g pointerEvents="none">
              <polyline
                points={
                  cursorWorld
                    ? [...polygonDraft, cursorWorld].map((p) => `${p.x},${p.y}`).join(' ')
                    : polygonDraft.map((p) => `${p.x},${p.y}`).join(' ')
                }
                fill={polygonDraft.length >= 3 ? activeLayerMeta.fillColor : 'none'}
                stroke={activeLayerMeta.strokeColor}
                strokeWidth={2 / Math.max(0.25, zoom)}
              />
              {polygonDraft.length >= 3 && (
                <line
                  x1={polygonDraft[polygonDraft.length - 1].x}
                  y1={polygonDraft[polygonDraft.length - 1].y}
                  x2={polygonDraft[0].x}
                  y2={polygonDraft[0].y}
                  stroke={activeLayerMeta.strokeColor}
                  strokeOpacity={0.65}
                  strokeWidth={1.5 / Math.max(0.25, zoom)}
                  strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                />
              )}
              {polygonDraft.map((pt, i) => (
                <circle
                  key={i}
                  cx={pt.x}
                  cy={pt.y}
                  r={(i === 0 ? 6 : 4) / Math.max(0.25, zoom)}
                  fill={i === 0 ? '#FFFFFF' : activeLayerMeta.strokeColor}
                  stroke="#0B0F17"
                  strokeWidth={1.5 / Math.max(0.25, zoom)}
                />
              ))}
            </g>
          )}

          {/* Live Draft: Freehand */}
          {activeTool === 'freehand' && freehandDraft.length > 1 && (
            <polyline
              points={freehandDraft.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={activeLayerMeta.fillColor}
              stroke={activeLayerMeta.strokeColor}
              strokeWidth={2.2 / Math.max(0.25, zoom)}
              strokeLinecap="round"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          )}
        </svg>
      </div>

      {/* Contextual Active-Draw Prompts */}
      {isDrawingGuide && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-md bg-amber-500/95 text-slate-950 text-xs font-semibold z-40">
          引导线模式：在当前选中槽位内拖动绘制 2:1 {GUIDE_KIND_META[activeGuideKind].label}走向
        </div>
      )}

      {!isDrawingGuide && activeTool === 'polygon' && polygonDraft.length > 0 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-md bg-slate-900/95 border border-slate-700 text-xs text-slate-200 flex items-center gap-3 z-40">
          <span>
            已添加 <strong className="font-mono-tabular text-teal-300">{polygonDraft.length}</strong> 点 · 按 <kbd className="font-mono-tabular text-teal-300">C</kbd> 或双击闭合
          </span>
          {polygonDraft.length >= 3 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClosePolygonDraft();
              }}
              className="px-2 py-0.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold cursor-pointer"
            >
              立即闭合
            </button>
          )}
        </div>
      )}

      {/* Floating Bottom-Center Canvas Control Strip */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3.5 left-1/2 -translate-x-1/2 max-w-[96%] overflow-x-auto bg-[#0F1522]/95 backdrop-blur-sm border border-slate-800 rounded-lg px-2 py-1.5 flex items-center gap-1.5 z-40 shadow-lg"
      >
        {/* Zoom & Fit */}
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.12, z * 0.85))}
          title="缩小"
          className="w-7 h-7 rounded flex items-center justify-center text-slate-300 hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono-tabular text-xs text-slate-200 w-11 text-center shrink-0">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(3.5, z * 1.15))}
          title="放大"
          className="w-7 h-7 rounded flex items-center justify-center text-slate-300 hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={fitViewportToMap}
          title="居中适配画布"
          className="h-7 px-2 rounded flex items-center gap-1 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>居中</span>
        </button>

        <div className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" />

        {/* 5 Layer View Modes (Tab) */}
        <div className="flex items-center gap-0.5 bg-[#0B0F17] p-0.5 rounded-md border border-slate-800/80 shrink-0">
          {VIEW_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChangeViewMode(m.id)}
              title="切换分层视图 (Tab)"
              className={`h-6 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === m.id
                  ? 'bg-teal-500/20 text-teal-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" />

        {/* Hide Cards (H) */}
        <button
          type="button"
          onClick={onToggleHideCards}
          title="隐藏/显示扩图卡片与角标 (快捷键 H)"
          className={`h-7 px-2 rounded flex items-center gap-1 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            hideCards
              ? 'bg-amber-500/20 text-amber-300'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          {hideCards ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{hideCards ? '显示卡片' : '藏卡(H)'}</span>
        </button>

        {/* Overlap Bands */}
        <button
          type="button"
          onClick={() => setShowOverlapBands((v) => !v)}
          className={`h-7 px-2 rounded flex items-center gap-1 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            showOverlapBands
              ? 'bg-teal-500/15 text-teal-300'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>重叠带</span>
        </button>

        {/* 2:1 Iso Grid + Size Slider */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowIsoGrid((v) => !v)}
            className={`h-7 px-2 rounded flex items-center gap-1 text-xs transition-colors cursor-pointer whitespace-nowrap ${
              showIsoGrid
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>2:1网格</span>
          </button>
          {showIsoGrid && (
            <input
              type="range"
              min={32}
              max={160}
              step={8}
              value={isoGridSize}
              onChange={(e) => setIsoGridSize(Number(e.target.value))}
              title={`2:1 菱形网格间距：${isoGridSize}px`}
              className="studio-slider w-14 cursor-pointer"
            />
          )}
        </div>

        {/* Seam Feathering */}
        <button
          type="button"
          onClick={() => setFeatherSeams((v) => !v)}
          className={`h-7 px-2 rounded text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            featherSeams
              ? 'bg-slate-800 text-slate-100'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          羽化
        </button>
      </div>
    </main>
  );
};
