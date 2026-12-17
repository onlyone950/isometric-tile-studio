/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopToolbar } from './components/TopToolbar';
import { LeftAnnotationPanel } from './components/LeftAnnotationPanel';
import { MapCanvas } from './components/MapCanvas';
import { RightInspectorPanel } from './components/RightInspectorPanel';
import { ExportModal } from './components/ExportModal';
import { ConfirmModal } from './components/ConfirmModal';
import {
  AnnotationRegion,
  AnnotationSnapshot,
  CanvasViewMode,
  ComfyConnectionStatus,
  ComfyUIConfig,
  ContinuityGuideLine,
  createUuid,
  DEFAULT_STYLE_ANCHOR_CONFIG,
  DEFAULT_TILE_BLEND_CONFIG,
  DrawTool,
  EngineMode,
  ExtractedProp,
  GeminiConfig,
  GuideKind,
  InpaintPatch,
  InteractivePoint,
  LAYER_CONFIGS,
  LAYER_MAP,
  LayerId,
  MapTile,
  OverlapCompositeResult,
  Point,
  ProjectSnapshot,
  StyleAnchorConfig,
  StylePreset,
  SubdivisionMode,
  TileBlendConfig,
  TileCandidate,
  tileCoordKey,
} from './types/map';
import {
  applyFeatheredPatchMask,
  buildLocalInpaintCrop,
  buildOverlapComposite,
  cropOutpaintResultToTile,
  detectClosestAspectRatio,
  ensurePngDataUrl,
  extractPropFromStitchedMap,
  findOwningTileKey,
  findOwningTileKeyForPoint,
  getExpansionSlots,
  getPolygonMaxY,
  getTileMetrics,
  getTileRect,
  normalizeImageToTileSize,
  TileMetrics,
} from './utils/tileGeometry';
import {
  cancelComfyUIPrompt,
  DEFAULT_COMFYUI_CONFIG,
  DEFAULT_NEGATIVE_PROMPT,
  DEFAULT_POSITIVE_PROMPT,
  detectComfyWorkflowHasPadNode,
  fetchLatestComfyUIOutputImage,
  generateTile,
  isAbortError,
  runLocalInpaint,
  testComfyUIConnection,
} from './services/generationEngine';
import {
  loadStoredComfyBaseUrl,
  normalizeComfyBaseUrl,
  saveStoredComfyBaseUrl,
} from './config/comfyui';
import {
  DEFAULT_STYLE_PRESET_ID,
  findStylePresetById,
} from './config/stylePresets';
import {
  assembleLayeredPrompts,
  DEFAULT_DIRECTION_GUIDE_PROMPT,
  sanitizePromptText,
} from './utils/promptBuilder';
import { harmonizeTileWithNeighbors } from './utils/colorHarmonizer';
import {
  migrateAndValidateProjectSnapshot,
  resolveInferenceSizeConfig,
  sanitizeStyleAnchorConfig,
  sanitizeTileBlendConfig,
} from './utils/projectMigration';
import {
  readStorageArray,
  readStorageJson,
  readStorageString,
  writeStorageJson,
  writeStorageString,
} from './utils/storage';
import { downloadProjectSnapshot } from './utils/unityExport';
import sampleTileImageUrl from './assets/images/chenjie_outer_sect_tile_1797336641285.jpg';

interface ActiveGenerationTask {
  taskId: string;
  key: string;
  controller: AbortController;
  engine: EngineMode;
  promptId?: string;
  baseUrl?: string;
  startedAt: number;
}

const SAMPLE_TILE_IMAGE_URL = sampleTileImageUrl;

const STORAGE_KEYS = {
  comfyConfig: 'chenjie_iso_comfy_config_v2',
  geminiConfig: 'chenjie_iso_gemini_config_v2',
  prompts: 'chenjie_iso_prompts_v2',
  appendPrompts: 'chenjie_iso_append_prompts_v1',
  engineMode: 'chenjie_iso_engine_mode_v2',
  blendConfig: 'chenjie_iso_blend_config_v1',
  styleAnchorConfig: 'chenjie_iso_style_anchor_v1',
  activeStylePresetId: 'chenjie_iso_style_preset_id_v1',
  customStylePresets: 'chenjie_iso_custom_style_presets_v1',
};

const VIEW_MODE_ORDER: CanvasViewMode[] = [
  'full',
  'ground',
  'props',
  'mask_black',
  'mask_white',
];

function loadJsonStorage<T extends object>(key: string, fallback: T): T {
  return readStorageJson(key, fallback);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('读取文件失败'));
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

function translateSnapshotForOverlapChange(
  snapshot: AnnotationSnapshot,
  oldMetrics: TileMetrics,
  newMetrics: TileMetrics
): AnnotationSnapshot {
  const getDelta = (tileKey: string | null): Point => {
    if (!tileKey) return { x: 0, y: 0 };
    const [col, row] = tileKey.split(',').map(Number);
    if (Number.isNaN(col) || Number.isNaN(row)) return { x: 0, y: 0 };
    const oldRect = getTileRect(col, row, oldMetrics);
    const newRect = getTileRect(col, row, newMetrics);
    return { x: newRect.x - oldRect.x, y: newRect.y - oldRect.y };
  };

  return {
    regions: snapshot.regions.map((reg) => {
      const { x: dx, y: dy } = getDelta(reg.tileKey);
      if (dx === 0 && dy === 0) return reg;
      return {
        ...reg,
        points: reg.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        pivotY: typeof reg.pivotY === 'number' ? reg.pivotY + dy : reg.pivotY,
      };
    }),
    points: snapshot.points.map((pt) => {
      const { x: dx, y: dy } = getDelta(pt.tileKey);
      if (dx === 0 && dy === 0) return pt;
      return { ...pt, x: pt.x + dx, y: pt.y + dy };
    }),
    props: snapshot.props.map((prop) => {
      const { x: dx, y: dy } = getDelta(prop.tileKey);
      if (dx === 0 && dy === 0) return prop;
      return {
        ...prop,
        x: prop.x + dx,
        y: prop.y + dy,
        pivotY: prop.pivotY + dy,
      };
    }),
  };
}

export default function App() {
  // Core Map State
  const [tiles, setTiles] = useState<Record<string, MapTile>>({});
  const [tileDimensions, setTileDimensions] = useState({ width: 1344, height: 768 });
  const [subdivisionMode, setSubdivisionMode] = useState<SubdivisionMode>(4);
  const [overlapX, setOverlapX] = useState(15);
  const [overlapY, setOverlapY] = useState(10);
  const [maxGridRadius] = useState(8); // 16x16 infinite outward growth boundary
  const [selectedCoordKey, setSelectedCoordKey] = useState<string | null>(null);
  const [resetFitCounter, setResetFitCounter] = useState(0);

  // Per-slot & shared append prompts (persisted in localStorage) + 2:1 continuity guides
  const [slotCustomPrompts, setSlotCustomPrompts] = useState<Record<string, string>>(() => {
    const saved = loadJsonStorage<{
      sharedAppendPrompt?: string;
      keepAppendAcrossSlots?: boolean;
      slotCustomPrompts?: Record<string, string>;
    }>(STORAGE_KEYS.appendPrompts, {});
    return saved.slotCustomPrompts && typeof saved.slotCustomPrompts === 'object'
      ? saved.slotCustomPrompts
      : {};
  });
  const [sharedAppendPrompt, setSharedAppendPrompt] = useState<string>(() => {
    const saved = loadJsonStorage<{
      sharedAppendPrompt?: string;
    }>(STORAGE_KEYS.appendPrompts, {});
    return typeof saved.sharedAppendPrompt === 'string' ? saved.sharedAppendPrompt : '';
  });
  const [keepAppendAcrossSlots, setKeepAppendAcrossSlots] = useState<boolean>(() => {
    const saved = loadJsonStorage<{
      keepAppendAcrossSlots?: boolean;
    }>(STORAGE_KEYS.appendPrompts, {});
    return typeof saved.keepAppendAcrossSlots === 'boolean' ? saved.keepAppendAcrossSlots : true;
  });
  const [slotGuides, setSlotGuides] = useState<Record<string, ContinuityGuideLine[]>>({});
  const [isDrawingGuide, setIsDrawingGuide] = useState(false);
  const [activeGuideKind, setActiveGuideKind] = useState<GuideKind>('road');

  // View & UI Visibility
  const [viewMode, setViewMode] = useState<CanvasViewMode>('full');
  const [hideCards, setHideCards] = useState(false);

  // Dual Engine State
  const [engineMode, setEngineMode] = useState<EngineMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.engineMode);
      return saved === 'gemini' ? 'gemini' : 'comfyui';
    } catch {
      return 'comfyui';
    }
  });

  const [comfyConfig, setComfyConfig] = useState<ComfyUIConfig>(() => {
    const saved = loadJsonStorage(STORAGE_KEYS.comfyConfig, DEFAULT_COMFYUI_CONFIG);
    const resolvedBaseUrl = loadStoredComfyBaseUrl(saved.baseUrl || DEFAULT_COMFYUI_CONFIG.baseUrl);
    return {
      ...saved,
      baseUrl: resolvedBaseUrl,
    };
  });

  const [comfyConnectionStatus, setComfyConnectionStatus] = useState<ComfyConnectionStatus>({
    state: 'idle',
    ok: false,
    message: '',
  });
  const comfyConnAbortRef = useRef<AbortController | null>(null);

  const [geminiConfig, setGeminiConfig] = useState<GeminiConfig>(() =>
    loadJsonStorage<GeminiConfig>(STORAGE_KEYS.geminiConfig, {
      model: 'gemini-3.1-flash-lite-image',
      aspectRatio: '16:9',
      imageSize: '1K',
    })
  );

  const [positivePrompt, setPositivePrompt] = useState<string>(() => {
    const saved = loadJsonStorage(STORAGE_KEYS.prompts, {
      positive: DEFAULT_POSITIVE_PROMPT,
      directionGuide: DEFAULT_DIRECTION_GUIDE_PROMPT,
      negative: DEFAULT_NEGATIVE_PROMPT,
    });
    return saved.positive;
  });

  const [directionGuidePrompt, setDirectionGuidePrompt] = useState<string>(() => {
    const saved = loadJsonStorage(STORAGE_KEYS.prompts, {
      positive: DEFAULT_POSITIVE_PROMPT,
      directionGuide: DEFAULT_DIRECTION_GUIDE_PROMPT,
      negative: DEFAULT_NEGATIVE_PROMPT,
    });
    return saved.directionGuide ?? DEFAULT_DIRECTION_GUIDE_PROMPT;
  });

  const [negativePrompt, setNegativePrompt] = useState<string>(() => {
    const saved = loadJsonStorage(STORAGE_KEYS.prompts, {
      positive: DEFAULT_POSITIVE_PROMPT,
      directionGuide: DEFAULT_DIRECTION_GUIDE_PROMPT,
      negative: DEFAULT_NEGATIVE_PROMPT,
    });
    return saved.negative;
  });

  // Blend & Color Harmonization + Style Presets & Style Anchor
  const [blendConfig, setBlendConfig] = useState<TileBlendConfig>(() =>
    sanitizeTileBlendConfig(
      readStorageJson(STORAGE_KEYS.blendConfig, DEFAULT_TILE_BLEND_CONFIG)
    )
  );
  const [styleAnchorConfig, setStyleAnchorConfig] = useState<StyleAnchorConfig>(() =>
    sanitizeStyleAnchorConfig(
      readStorageJson(STORAGE_KEYS.styleAnchorConfig, DEFAULT_STYLE_ANCHOR_CONFIG)
    )
  );
  const [activeStylePresetId, setActiveStylePresetId] = useState<string>(() =>
    readStorageString(STORAGE_KEYS.activeStylePresetId, DEFAULT_STYLE_PRESET_ID)
  );
  const [customStylePresets, setCustomStylePresets] = useState<StylePreset[]>(() =>
    readStorageArray<StylePreset>(STORAGE_KEYS.customStylePresets, [])
  );
  const [isReharmonizingTile, setIsReharmonizingTile] = useState(false);

  const resolvedInferenceSize = useMemo(
    () => resolveInferenceSizeConfig(comfyConfig),
    [comfyConfig]
  );

  const activeStylePreset = useMemo(
    () => findStylePresetById(activeStylePresetId, customStylePresets),
    [activeStylePresetId, customStylePresets]
  );

  // Batch Queue & Concurrency
  const [maxConcurrency, setMaxConcurrency] = useState(1);
  const [queuedSlotKeys, setQueuedSlotKeys] = useState<string[]>([]);
  const [activeRunningKeys, setActiveRunningKeys] = useState<string[]>([]);
  const [isQueueRunning, setIsQueueRunning] = useState(false);

  // Isolated Task Lifecycle Registry (taskId + AbortController + ComfyUI promptId per job key)
  const activeTasksRef = useRef<Map<string, ActiveGenerationTask>>(new Map());
  const lastComfyPromptIdsRef = useRef<Map<string, string>>(new Map());
  const [isPullingComfyOutput, setIsPullingComfyOutput] = useState(false);
  const tilesRef = useRef(tiles);
  tilesRef.current = tiles;

  // Right Inspector & Composite Preview
  const [rightTab, setRightTab] = useState<'engine' | 'tile' | 'queue'>('engine');
  const [compositePreview, setCompositePreview] = useState<OverlapCompositeResult | null>(null);
  const [isComputingComposite, setIsComputingComposite] = useState(false);

  // Annotation Layers, Waypoints, Extracted Props, & Unified Undo/Redo History
  const [activeTool, setActiveTool] = useState<DrawTool>('pan');
  const [activeLayerId, setActiveLayerId] = useState<LayerId>('occlusion');
  const [layerVisibility, setLayerVisibility] = useState<Record<LayerId, boolean>>({
    occlusion: true,
    collision: true,
    adjustment: true,
    topmost: true,
    triggers: true,
  });
  const [isolatedLayerId, setIsolatedLayerId] = useState<LayerId | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [polygonDraft, setPolygonDraft] = useState<Point[]>([]);
  const [defaultPointTag, setDefaultPointTag] = useState('Teleport_Gate');

  const [history, setHistory] = useState<{
    past: AnnotationSnapshot[];
    present: AnnotationSnapshot;
    future: AnnotationSnapshot[];
  }>({
    past: [],
    present: { regions: [], points: [], props: [] },
    future: [],
  });

  const regions = history.present.regions;
  const points = history.present.points;
  const props = history.present.props;

  // Seam Inpaint Brush & Patches
  const [brushRadius, setBrushRadius] = useState(28);
  const [inpaintPrompt, setInpaintPrompt] = useState(
    'seamless 2:1 isometric stone flagstone path and courtyard foliage connection'
  );
  const [inpaintStrokes, setInpaintStrokes] = useState<Point[][]>([]);
  const [inpaintPatches, setInpaintPatches] = useState<InpaintPatch[]>([]);
  const [isRunningSeamInpaint, setIsRunningSeamInpaint] = useState(false);
  const [isProcessingProp, setIsProcessingProp] = useState(false);

  // Modals & Toast
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [pendingReplaceCenter, setPendingReplaceCenter] = useState<{
    dataUrl: string;
    width: number;
    height: number;
    sourceLabel: string;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4200);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  // Persist user engine preferences locally with quota error awareness
  useEffect(() => {
    writeStorageString(STORAGE_KEYS.engineMode, engineMode);
  }, [engineMode]);

  useEffect(() => {
    const res = writeStorageJson(STORAGE_KEYS.comfyConfig, comfyConfig);
    if (!res.ok && res.quotaExceeded && res.error) {
      showToast(res.error);
    }
    saveStoredComfyBaseUrl(comfyConfig.baseUrl);
  }, [comfyConfig, showToast]);

  // Reset stale connection status if user edits baseUrl
  useEffect(() => {
    const normalized = normalizeComfyBaseUrl(comfyConfig.baseUrl);
    setComfyConnectionStatus((prev) => {
      if (prev.state === 'idle' || prev.checkedUrl === normalized) return prev;
      return { state: 'idle', ok: false, message: '' };
    });
  }, [comfyConfig.baseUrl]);

  const handleTestComfyConnection = useCallback(async (overrideUrl?: string) => {
    if (comfyConnAbortRef.current) {
      comfyConnAbortRef.current.abort();
      comfyConnAbortRef.current = null;
    }
    const controller = new AbortController();
    comfyConnAbortRef.current = controller;

    const targetUrl = overrideUrl !== undefined ? overrideUrl : comfyConfig.baseUrl;
    const normalized = normalizeComfyBaseUrl(targetUrl);
    setComfyConnectionStatus({
      state: 'testing',
      ok: false,
      message: '正在检测 ComfyUI 服务连通性...',
      checkedUrl: normalized,
    });

    const result = await testComfyUIConnection(targetUrl, controller.signal);
    if (comfyConnAbortRef.current === controller) {
      comfyConnAbortRef.current = null;
      setComfyConnectionStatus(result);
    }
    return result;
  }, [comfyConfig.baseUrl]);

  useEffect(() => {
    writeStorageJson(STORAGE_KEYS.geminiConfig, geminiConfig);
  }, [geminiConfig]);

  useEffect(() => {
    writeStorageJson(STORAGE_KEYS.prompts, {
      positive: positivePrompt,
      directionGuide: directionGuidePrompt,
      negative: negativePrompt,
    });
  }, [positivePrompt, directionGuidePrompt, negativePrompt]);

  useEffect(() => {
    writeStorageJson(STORAGE_KEYS.appendPrompts, {
      sharedAppendPrompt,
      keepAppendAcrossSlots,
      slotCustomPrompts,
    });
  }, [sharedAppendPrompt, keepAppendAcrossSlots, slotCustomPrompts]);

  useEffect(() => {
    writeStorageJson(STORAGE_KEYS.blendConfig, blendConfig);
  }, [blendConfig]);

  useEffect(() => {
    const res = writeStorageJson(STORAGE_KEYS.styleAnchorConfig, styleAnchorConfig);
    if (!res.ok && res.quotaExceeded && res.error) {
      showToast(res.error);
    }
  }, [styleAnchorConfig, showToast]);

  useEffect(() => {
    writeStorageString(STORAGE_KEYS.activeStylePresetId, activeStylePresetId);
  }, [activeStylePresetId]);

  useEffect(() => {
    const res = writeStorageJson(STORAGE_KEYS.customStylePresets, customStylePresets);
    if (!res.ok && res.quotaExceeded && res.error) {
      showToast(res.error);
    }
  }, [customStylePresets, showToast]);

  // Derived Geometry Metrics & Dynamic Frontier Slots
  const metrics = useMemo(
    () =>
      getTileMetrics(
        tileDimensions.width,
        tileDimensions.height,
        overlapX,
        overlapY,
        subdivisionMode
      ),
    [tileDimensions.width, tileDimensions.height, overlapX, overlapY, subdivisionMode]
  );

  const expansionSlots = useMemo(
    () => getExpansionSlots(tiles, metrics, overlapX, overlapY, maxGridRadius),
    [tiles, metrics, overlapX, overlapY, maxGridRadius]
  );

  const generatedTileCount = useMemo(
    () => Object.values(tiles).filter((t) => t.status === 'generated').length,
    [tiles]
  );

  const selectedTile = selectedCoordKey ? tiles[selectedCoordKey] ?? null : null;
  const selectedSlot = selectedCoordKey
    ? expansionSlots.find((s) => s.key === selectedCoordKey) ?? null
    : null;

  // Synchronized Overlap Slider Handlers (auto-translates regions/points/props + history)
  const handleChangeOverlapX = useCallback(
    (nextX: number) => {
      const oldMetrics = getTileMetrics(
        tileDimensions.width,
        tileDimensions.height,
        overlapX,
        overlapY,
        subdivisionMode
      );
      const newMetrics = getTileMetrics(
        tileDimensions.width,
        tileDimensions.height,
        nextX,
        overlapY,
        subdivisionMode
      );
      setOverlapX(nextX);
      setHistory((prev) => ({
        past: prev.past.map((s) => translateSnapshotForOverlapChange(s, oldMetrics, newMetrics)),
        present: translateSnapshotForOverlapChange(prev.present, oldMetrics, newMetrics),
        future: prev.future.map((s) =>
          translateSnapshotForOverlapChange(s, oldMetrics, newMetrics)
        ),
      }));
    },
    [tileDimensions.width, tileDimensions.height, overlapX, overlapY, subdivisionMode]
  );

  const handleChangeOverlapY = useCallback(
    (nextY: number) => {
      const oldMetrics = getTileMetrics(
        tileDimensions.width,
        tileDimensions.height,
        overlapX,
        overlapY,
        subdivisionMode
      );
      const newMetrics = getTileMetrics(
        tileDimensions.width,
        tileDimensions.height,
        overlapX,
        nextY,
        subdivisionMode
      );
      setOverlapY(nextY);
      setHistory((prev) => ({
        past: prev.past.map((s) => translateSnapshotForOverlapChange(s, oldMetrics, newMetrics)),
        present: translateSnapshotForOverlapChange(prev.present, oldMetrics, newMetrics),
        future: prev.future.map((s) =>
          translateSnapshotForOverlapChange(s, oldMetrics, newMetrics)
        ),
      }));
    },
    [tileDimensions.width, tileDimensions.height, overlapX, overlapY, subdivisionMode]
  );

  const handleChangeSubdivisionMode = useCallback(
    (nextMode: SubdivisionMode) => {
      setSubdivisionMode(nextMode);
      setQueuedSlotKeys([]);
      setIsQueueRunning(false);
      showToast(
        nextMode === 4
          ? '已切换为 4 分扩图模式（上下左右标准整块）'
          : nextMode === 8
            ? '已切换为 8 分扩图模式（九宫格外圈含角块）'
            : '已切换为 12 分精细扩图模式（外围半幅子网格，更低显存压力）'
      );
    },
    [showToast]
  );

  // Recompute cropped overlap reference + outpaint mask when selected slot, guides, or overlap changes
  useEffect(() => {
    if (!selectedCoordKey) {
      setCompositePreview(null);
      return;
    }
    const [colStr, rowStr] = selectedCoordKey.split(',');
    const col = Number(colStr);
    const row = Number(rowStr);
    if (Number.isNaN(col) || Number.isNaN(row) || (col === 0 && row === 0)) {
      setCompositePreview(null);
      return;
    }

    let cancelled = false;
    setIsComputingComposite(true);

    buildOverlapComposite(col, row, tiles, metrics, overlapX, overlapY, {
      guides: slotGuides[selectedCoordKey] ?? [],
      sliceTo1024: comfyConfig.sliceTo1024,
      inferenceSize: resolvedInferenceSize,
      styleAnchorConfig,
      invertMask: Boolean(comfyConfig.invertMask),
    })
      .then((res) => {
        if (!cancelled) {
          setCompositePreview(res.anchors.length > 0 ? res : null);
        }
      })
      .catch(() => {
        if (!cancelled) setCompositePreview(null);
      })
      .finally(() => {
        if (!cancelled) setIsComputingComposite(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedCoordKey,
    tiles,
    metrics,
    overlapX,
    overlapY,
    slotGuides,
    comfyConfig.sliceTo1024,
    comfyConfig.invertMask,
    resolvedInferenceSize,
    styleAnchorConfig,
  ]);

  // Synchronize React running-keys view directly from the authoritative task map
  const syncActiveRunningKeys = useCallback(() => {
    const tileKeys = Array.from(activeTasksRef.current.keys()).filter(
      (k) => k !== 'seam_inpaint' && k !== 'prop_hole'
    );
    setActiveRunningKeys(tileKeys);
  }, []);

  const isTaskCurrent = useCallback((key: string, taskId: string): boolean => {
    return activeTasksRef.current.get(key)?.taskId === taskId;
  }, []);

  // Terminate a single task cleanly: remove registry lock BEFORE aborting so immediate re-runs never collide
  const terminateTask = useCallback(
    (key: string, options?: { notifyServer?: boolean }) => {
      const task = activeTasksRef.current.get(key);
      if (!task) {
        syncActiveRunningKeys();
        return;
      }
      activeTasksRef.current.delete(key);
      syncActiveRunningKeys();
      task.controller.abort();

      if (options?.notifyServer && task.engine === 'comfyui' && task.baseUrl) {
        void cancelComfyUIPrompt(task.baseUrl, task.promptId);
      }
    },
    [syncActiveRunningKeys]
  );

  // Abort all active requests & clear all locks cleanly
  const abortAllActiveTasks = useCallback(
    (notifyServer = true) => {
      const snapshot = Array.from(activeTasksRef.current.values());
      activeTasksRef.current.clear();
      setActiveRunningKeys([]);
      setIsQueueRunning(false);
      setIsRunningSeamInpaint(false);
      setIsProcessingProp(false);

      for (const task of snapshot) {
        task.controller.abort();
        if (notifyServer && task.engine === 'comfyui' && task.baseUrl) {
          void cancelComfyUIPrompt(task.baseUrl, task.promptId);
        }
      }
    },
    []
  );

  // Ensure all in-flight controllers & connection probes abort cleanly on unmount
  useEffect(() => {
    return () => {
      comfyConnAbortRef.current?.abort();
      comfyConnAbortRef.current = null;
      abortAllActiveTasks(false);
    };
  }, [abortAllActiveTasks]);

  // Commit fresh center tile (0,0) and reset workspace cleanly
  const commitFreshCenterImage = useCallback(
    (dataUrl: string, width: number, height: number, sourceLabel: string) => {
      abortAllActiveTasks();
      const centerKey = tileCoordKey(0, 0);
      const initialCand: TileCandidate = {
        id: createUuid(),
        imageDataUrl: dataUrl,
        engine: 'imported',
        createdAt: Date.now(),
      };
      setTileDimensions({ width, height });
      setGeminiConfig((prev) => ({
        ...prev,
        aspectRatio: detectClosestAspectRatio(width, height),
      }));
      setTiles({
        [centerKey]: {
          key: centerKey,
          uuid: createUuid(),
          col: 0,
          row: 0,
          isCenterTile: true,
          locked: true,
          imageDataUrl: dataUrl,
          width,
          height,
          engine: 'imported',
          createdAt: Date.now(),
          status: 'generated',
          candidates: [initialCand],
          activeCandidateId: initialCand.id,
        },
      });
      setHistory({
        past: [],
        present: { regions: [], points: [], props: [] },
        future: [],
      });
      setInpaintStrokes([]);
      setInpaintPatches([]);
      setSlotGuides({});
      setQueuedSlotKeys([]);
      setSelectedRegionId(null);
      setSelectedPointId(null);
      setSelectedPropId(null);
      setSelectedCoordKey(subdivisionMode === 12 ? tileCoordKey(2, 0) : tileCoordKey(1, 0));
      setRightTab('tile');
      setResetFitCounter((c) => c + 1);
      showToast(`已载入中心主图 (${width}×${height} 真 PNG) · ${sourceLabel}`);
    },
    [abortAllActiveTasks, subdivisionMode, showToast]
  );

  // Guarded center image replacement (shows in-app confirmation modal if map has existing content)
  const requestReplaceCenterImage = useCallback(
    (dataUrl: string, width: number, height: number, sourceLabel: string) => {
      const hasExistingWork =
        Object.keys(tiles).length > 0 ||
        regions.length > 0 ||
        points.length > 0 ||
        props.length > 0;
      if (hasExistingWork) {
        setPendingReplaceCenter({ dataUrl, width, height, sourceLabel });
      } else {
        commitFreshCenterImage(dataUrl, width, height, sourceLabel);
      }
    },
    [tiles, regions.length, points.length, props.length, commitFreshCenterImage]
  );

  const handleImportCenterImage = useCallback(
    async (file: File) => {
      try {
        const rawUrl = await fileToDataUrl(file);
        const { dataUrl, width, height } = await ensurePngDataUrl(rawUrl);
        requestReplaceCenterImage(dataUrl, width, height, file.name);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入主图失败');
      }
    },
    [requestReplaceCenterImage, showToast]
  );

  const handleLoadSampleImage = useCallback(async () => {
    try {
      const { dataUrl, width, height } = await ensurePngDataUrl(SAMPLE_TILE_IMAGE_URL);
      requestReplaceCenterImage(dataUrl, width, height, '《尘劫》外门古风示例');
    } catch {
      showToast('示例主图加载失败，请尝试导入本地图片。');
    }
  }, [requestReplaceCenterImage, showToast]);

  // Manual Import Image into any tile slot (always re-encoded as genuine PNG)
  const handleManualImportTile = useCallback(
    async (col: number, row: number, file: File) => {
      try {
        const rawUrl = await fileToDataUrl(file);
        if (col === 0 && row === 0) {
          const { dataUrl, width, height } = await ensurePngDataUrl(rawUrl);
          requestReplaceCenterImage(dataUrl, width, height, file.name);
          return;
        }
        const targetRect = getTileRect(col, row, metrics);
        const normalizedUrl = await normalizeImageToTileSize(
          rawUrl,
          targetRect.width,
          targetRect.height
        );
        const key = tileCoordKey(col, row);
        const newCand: TileCandidate = {
          id: createUuid(),
          imageDataUrl: normalizedUrl,
          engine: 'imported',
          createdAt: Date.now(),
        };
        setTiles((prev) => {
          const existing = prev[key];
          const prevCands = existing?.candidates ?? [];
          const nextCands = [newCand, ...prevCands].slice(0, 3);
          return {
            ...prev,
            [key]: {
              key,
              uuid: existing?.uuid || createUuid(),
              col,
              row,
              imageDataUrl: normalizedUrl,
              width: targetRect.width,
              height: targetRect.height,
              engine: 'imported',
              createdAt: Date.now(),
              status: 'generated',
              candidates: nextCands,
              activeCandidateId: newCand.id,
            },
          };
        });
        setSelectedCoordKey(key);
        showToast(`已手动回填分块 (${col}, ${row})（真 PNG 格式）`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入图片失败');
      }
    },
    [metrics, requestReplaceCenterImage, showToast]
  );

  const handlePullLatestComfyOutput = useCallback(
    async (col: number, row: number) => {
      if (col === 0 && row === 0) return;
      const key = tileCoordKey(col, row);
      setIsPullingComfyOutput(true);
      try {
        const lastPromptId = lastComfyPromptIdsRef.current.get(key);
        const fetched = await fetchLatestComfyUIOutputImage(
          comfyConfig.baseUrl,
          comfyConfig.outputNodeId,
          lastPromptId
        );
        const targetRect = getTileRect(col, row, metrics);
        let readyImageUrl = fetched.imageDataUrl;
        const padCtx =
          selectedCoordKey === key ? compositePreview?.comfyPadContext : undefined;
        if (padCtx && detectComfyWorkflowHasPadNode(comfyConfig.workflowJson)) {
          const probeImg = await new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = fetched.imageDataUrl;
          });
          if (probeImg) {
            const imgRatio = probeImg.naturalWidth / Math.max(1, probeImg.naturalHeight);
            const paddedRatio = padCtx.totalWidth / Math.max(1, padCtx.totalHeight);
            const tileRatio = targetRect.width / Math.max(1, targetRect.height);
            if (Math.abs(imgRatio - paddedRatio) < Math.abs(imgRatio - tileRatio)) {
              readyImageUrl = await cropOutpaintResultToTile(
                fetched.imageDataUrl,
                padCtx.cropNormX,
                padCtx.cropNormY,
                padCtx.cropNormW,
                padCtx.cropNormH
              );
            }
          }
        }
        const normalizedUrl = await normalizeImageToTileSize(
          readyImageUrl,
          targetRect.width,
          targetRect.height
        );
        const harmonized = await harmonizeTileWithNeighbors(
          normalizedUrl,
          col,
          row,
          tilesRef.current,
          metrics,
          blendConfig
        );
        const newCand: TileCandidate = {
          id: createUuid(),
          imageDataUrl: harmonized.imageDataUrl,
          rawImageDataUrl: normalizedUrl,
          colorMatchApplied: harmonized.applied,
          engine: 'comfyui',
          createdAt: Date.now(),
        };
        setTiles((prev) => {
          const existing = prev[key];
          const prevCands = existing?.candidates ?? [];
          const nextCands = [newCand, ...prevCands].slice(0, 3);
          return {
            ...prev,
            [key]: {
              key,
              uuid: existing?.uuid || createUuid(),
              col,
              row,
              imageDataUrl: harmonized.imageDataUrl,
              width: targetRect.width,
              height: targetRect.height,
              engine: 'comfyui',
              createdAt: Date.now(),
              status: 'generated',
              progressText: undefined,
              errorMessage: undefined,
              candidates: nextCands,
              activeCandidateId: newCand.id,
              lastDiagnostics: existing?.lastDiagnostics
                ? {
                    ...existing.lastDiagnostics,
                    colorMatchDelta: harmonized.delta,
                  }
                : undefined,
            },
          };
        });
        setSelectedCoordKey(key);
        showToast(
          `已从 ComfyUI 节点 #${fetched.resolvedNodeId} 拉取最新出图（${fetched.filename}）并回填分块 (${col}, ${row})${harmonized.applied ? '（含色彩校正）' : ''}`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '拉取 ComfyUI 最新出图失败');
      } finally {
        setIsPullingComfyOutput(false);
      }
    },
    [
      comfyConfig.baseUrl,
      comfyConfig.outputNodeId,
      comfyConfig.workflowJson,
      compositePreview,
      metrics,
      blendConfig,
      selectedCoordKey,
      showToast,
    ]
  );

  // Cancel single tile generation immediately with full task/lock/server cleanup
  const handleCancelTileGeneration = useCallback(
    (key: string) => {
      terminateTask(key, { notifyServer: true });
      setQueuedSlotKeys((prev) => prev.filter((k) => k !== key));
      setTiles((prev) => {
        const existing = prev[key];
        if (!existing) return prev;
        // If tile had a previously generated candidate, restore it; otherwise remove generating placeholder
        if (existing.candidates && existing.candidates.length > 0) {
          const fallbackCand =
            existing.candidates.find((c) => c.id === existing.activeCandidateId) ||
            existing.candidates[0];
          return {
            ...prev,
            [key]: {
              ...existing,
              status: 'generated',
              imageDataUrl: fallbackCand.imageDataUrl,
              progressText: undefined,
              errorMessage: undefined,
            },
          };
        }
        const next = { ...prev };
        delete next[key];
        return next;
      });
      showToast(`已取消区块 (${key}) 的生成任务，可随时重新发起生成`);
    },
    [terminateTask, showToast]
  );

  // Core Dual-Engine Outpainting Flow with Isolated taskId, Fresh AbortController & Lock Safety
  const handleGenerateSlot = useCallback(
    async (col: number, row: number) => {
      const key = tileCoordKey(col, row);
      const targetRect = getTileRect(col, row, metrics);

      // Cleanly terminate any existing active request on this same slot before creating a fresh task
      terminateTask(key, { notifyServer: true });

      const taskId = createUuid();
      const controller = new AbortController();
      const normalizedBaseUrl = normalizeComfyBaseUrl(comfyConfig.baseUrl);
      const activeTask: ActiveGenerationTask = {
        taskId,
        key,
        controller,
        engine: engineMode,
        baseUrl: engineMode === 'comfyui' ? normalizedBaseUrl : undefined,
        startedAt: Date.now(),
      };
      activeTasksRef.current.set(key, activeTask);
      syncActiveRunningKeys();

      let composite: OverlapCompositeResult;
      try {
        composite = await buildOverlapComposite(
          col,
          row,
          tilesRef.current,
          metrics,
          overlapX,
          overlapY,
          {
            guides: slotGuides[key] ?? [],
            sliceTo1024: comfyConfig.sliceTo1024,
            inferenceSize: resolvedInferenceSize,
            styleAnchorConfig,
            invertMask: Boolean(comfyConfig.invertMask),
          }
        );

        if (!isTaskCurrent(key, taskId) || controller.signal.aborted) {
          return;
        }

        if (composite.anchors.length === 0) {
          if (isTaskCurrent(key, taskId)) {
            activeTasksRef.current.delete(key);
            syncActiveRunningKeys();
          }
          showToast('该区块周围没有已生成的相邻分块，无法裁剪重叠参考边缘。');
          return;
        }
      } catch (err) {
        if (isTaskCurrent(key, taskId)) {
          activeTasksRef.current.delete(key);
          syncActiveRunningKeys();
          showToast(err instanceof Error ? err.message : '裁剪重叠参考图失败');
        }
        return;
      }

      const customPart = (
        keepAppendAcrossSlots ? sharedAppendPrompt : slotCustomPrompts[key] || ''
      ).trim();
      const assembledPrompts = assembleLayeredPrompts({
        globalPositive: positivePrompt,
        directionGuide: directionGuidePrompt,
        slotCustomPrompt: customPart,
        globalNegative: negativePrompt,
        outpaintDirections: composite.outpaintDirections,
        guides: slotGuides[key] ?? [],
        guideSemantics: activeStylePreset?.guideSemantics,
      });
      const mergedPrompt = assembledPrompts.finalPositive;
      const cleanedNegative = assembledPrompts.finalNegative;

      setTiles((prev) => {
        const existing = prev[key];
        return {
          ...prev,
          [key]: {
            key,
            uuid: existing?.uuid || createUuid(),
            col,
            row,
            imageDataUrl: existing?.imageDataUrl || '',
            width: targetRect.width,
            height: targetRect.height,
            engine: engineMode,
            prompt: mergedPrompt,
            customPrompt: customPart,
            createdAt: Date.now(),
            status: 'generating',
            errorMessage: undefined,
            progressText: `正在准备${composite.expansionLabel}参考与遮罩...`,
            candidates: existing?.candidates ?? [],
            activeCandidateId: existing?.activeCandidateId,
            lastDiagnostics: existing?.lastDiagnostics,
          },
        };
      });

      try {
        const result = await generateTile({
          engine: engineMode,
          taskId,
          targetCol: col,
          targetRow: row,
          composite,
          overlapXPercent: overlapX,
          overlapYPercent: overlapY,
          positivePrompt: mergedPrompt,
          negativePrompt: cleanedNegative,
          comfyConfig: {
            ...comfyConfig,
            baseUrl: normalizedBaseUrl,
          },
          geminiConfig,
          signal: controller.signal,
          onPromptSubmitted: (promptId) => {
            lastComfyPromptIdsRef.current.set(key, promptId);
            const current = activeTasksRef.current.get(key);
            if (current && current.taskId === taskId) {
              current.promptId = promptId;
            }
          },
          onProgress: (stageText) => {
            if (!isTaskCurrent(key, taskId) || controller.signal.aborted) return;
            setTiles((prev) => {
              const cur = prev[key];
              if (!cur || cur.status !== 'generating') return prev;
              return { ...prev, [key]: { ...cur, progressText: stageText } };
            });
          },
        });

        if (!isTaskCurrent(key, taskId) || controller.signal.aborted) return;

        const normalizedUrl = await normalizeImageToTileSize(
          result.imageDataUrl,
          targetRect.width,
          targetRect.height
        );

        if (!isTaskCurrent(key, taskId) || controller.signal.aborted) return;

        const harmonized = await harmonizeTileWithNeighbors(
          normalizedUrl,
          col,
          row,
          tilesRef.current,
          metrics,
          blendConfig
        );

        if (!isTaskCurrent(key, taskId) || controller.signal.aborted) return;

        const finalDiagnostics = result.diagnostics
          ? {
              ...result.diagnostics,
              colorMatchDelta: harmonized.delta,
            }
          : undefined;

        const newCand: TileCandidate = {
          id: createUuid(),
          imageDataUrl: harmonized.imageDataUrl,
          rawImageDataUrl: normalizedUrl,
          colorMatchApplied: harmonized.applied,
          engine: result.engine,
          prompt: mergedPrompt,
          createdAt: Date.now(),
        };

        setTiles((prev) => {
          const existing = prev[key];
          const nextCands = [newCand, ...(existing?.candidates ?? [])].slice(0, 3);
          return {
            ...prev,
            [key]: {
              key,
              uuid: existing?.uuid || createUuid(),
              col,
              row,
              imageDataUrl: harmonized.imageDataUrl,
              width: targetRect.width,
              height: targetRect.height,
              engine: result.engine,
              prompt: mergedPrompt,
              customPrompt: customPart,
              createdAt: Date.now(),
              status: 'generated',
              progressText: undefined,
              errorMessage: undefined,
              candidates: nextCands,
              activeCandidateId: newCand.id,
              lastDiagnostics: finalDiagnostics,
            },
          };
        });

        const engineBadge =
          result.engine === 'comfyui'
            ? result.usedFallbackOutputNode && result.resolvedOutputNodeId
              ? `ComfyUI 兜底节点 #${result.resolvedOutputNodeId}`
              : 'ComfyUI'
            : 'Nano Banana';
        const colorBadge = harmonized.applied ? ' · 已色彩校正' : '';
        showToast(
          `分块 (${col}, ${row}) ${composite.expansionLabel}完成并已自动回填（${engineBadge}${colorBadge}）`
        );
      } catch (err) {
        if (!isTaskCurrent(key, taskId) || isAbortError(err, controller.signal)) {
          return;
        }
        const errMsg = err instanceof Error ? err.message : '生图失败，请检查引擎配置。';
        setTiles((prev) => {
          const existing = prev[key];
          return {
            ...prev,
            [key]: {
              key,
              uuid: existing?.uuid || createUuid(),
              col,
              row,
              imageDataUrl: existing?.imageDataUrl || '',
              width: targetRect.width,
              height: targetRect.height,
              engine: engineMode,
              createdAt: Date.now(),
              status: 'error',
              progressText: undefined,
              errorMessage: errMsg,
              candidates: existing?.candidates ?? [],
              activeCandidateId: existing?.activeCandidateId,
              lastDiagnostics: {
                timestamp: Date.now(),
                engine: engineMode,
                modeLabel: engineMode === 'gemini' ? 'Gemini 云端扩图' : 'ComfyUI 扩图',
                uploadWidth: composite.inferWidth,
                uploadHeight: composite.inferHeight,
                targetWidth: targetRect.width,
                targetHeight: targetRect.height,
                alignmentStep: composite.alignmentStep || resolvedInferenceSize.alignmentStep,
                injectedNodes: [],
                warnings: [errMsg],
                errorMessage: errMsg,
              },
            },
          };
        });
        showToast(errMsg);
      } finally {
        // Strictly release only this task's own registry entry & lock so a re-run is never disturbed
        if (isTaskCurrent(key, taskId)) {
          activeTasksRef.current.delete(key);
          syncActiveRunningKeys();
        }
      }
    },
    [
      metrics,
      overlapX,
      overlapY,
      slotGuides,
      slotCustomPrompts,
      sharedAppendPrompt,
      keepAppendAcrossSlots,
      engineMode,
      positivePrompt,
      directionGuidePrompt,
      negativePrompt,
      comfyConfig,
      geminiConfig,
      blendConfig,
      resolvedInferenceSize,
      styleAnchorConfig,
      activeStylePreset,
      terminateTask,
      syncActiveRunningKeys,
      isTaskCurrent,
      showToast,
    ]
  );

  // Non-destructive re-application of OKLab overlap color harmonization on an existing tile
  const handleReapplyColorHarmonize = useCallback(
    async (tileKey: string) => {
      const tile = tilesRef.current[tileKey];
      if (!tile || tile.status !== 'generated' || (tile.col === 0 && tile.row === 0)) return;
      const activeCand =
        tile.candidates.find((c) => c.id === tile.activeCandidateId) || tile.candidates[0];
      const rawSource = activeCand?.rawImageDataUrl || tile.imageDataUrl;
      if (!rawSource) return;

      setIsReharmonizingTile(true);
      try {
        const harmonized = await harmonizeTileWithNeighbors(
          rawSource,
          tile.col,
          tile.row,
          tilesRef.current,
          metrics,
          blendConfig
        );
        setTiles((prev) => {
          const cur = prev[tileKey];
          if (!cur) return prev;
          const updatedCands = cur.candidates.map((c) =>
            c.id === (cur.activeCandidateId || cur.candidates[0]?.id)
              ? {
                  ...c,
                  rawImageDataUrl: c.rawImageDataUrl || rawSource,
                  imageDataUrl: harmonized.imageDataUrl,
                  colorMatchApplied: harmonized.applied,
                }
              : c
          );
          return {
            ...prev,
            [tileKey]: {
              ...cur,
              imageDataUrl: harmonized.imageDataUrl,
              candidates: updatedCands,
              lastDiagnostics: cur.lastDiagnostics
                ? {
                    ...cur.lastDiagnostics,
                    colorMatchDelta: harmonized.delta,
                  }
                : undefined,
            },
          };
        });
        showToast(
          harmonized.applied
            ? `已按当前明度/色温参数重新校正分块 (${tile.col}, ${tile.row})`
            : `已还原分块 (${tile.col}, ${tile.row}) 的原始未校正像素`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '重新色彩校正失败');
      } finally {
        setIsReharmonizingTile(false);
      }
    },
    [metrics, blendConfig, showToast]
  );

  // Style Preset Handlers
  const handleApplyStylePreset = useCallback(
    (preset: StylePreset) => {
      setActiveStylePresetId(preset.id);
      setPositivePrompt(preset.globalPositive);
      setDirectionGuidePrompt(preset.directionGuide);
      setNegativePrompt(preset.globalNegative);
      if (preset.recommendedBlend) {
        setBlendConfig((prev) => sanitizeTileBlendConfig({ ...prev, ...preset.recommendedBlend }));
      }
      showToast(`已切换风格预设「${preset.name}」`);
    },
    [showToast]
  );

  const handleSaveCustomStylePreset = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const newPreset: StylePreset = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        builtIn: false,
        perspectiveTag: activeStylePreset?.perspectiveTag || '自定义 2D 地图',
        globalPositive: positivePrompt,
        directionGuide: directionGuidePrompt,
        globalNegative: negativePrompt,
        guideSemantics: activeStylePreset?.guideSemantics,
        recommendedBlend: { ...blendConfig },
        recommendedAlignment: resolvedInferenceSize.alignmentStep,
      };
      setCustomStylePresets((prev) => [newPreset, ...prev]);
      setActiveStylePresetId(newPreset.id);
      showToast(`已保存自定义预设「${trimmed}」`);
    },
    [
      positivePrompt,
      directionGuidePrompt,
      negativePrompt,
      activeStylePreset,
      blendConfig,
      resolvedInferenceSize.alignmentStep,
      showToast,
    ]
  );

  const handleDeleteCustomStylePreset = useCallback(
    (id: string) => {
      setCustomStylePresets((prev) => prev.filter((p) => p.id !== id));
      setActiveStylePresetId((cur) => (cur === id ? DEFAULT_STYLE_PRESET_ID : cur));
      showToast('已删除自定义预设');
    },
    [showToast]
  );

  const handleImportStylePreset = useCallback(
    (preset: StylePreset) => {
      const imported: StylePreset = {
        ...preset,
        builtIn: false,
      };
      setCustomStylePresets((prev) => [imported, ...prev.filter((p) => p.id !== imported.id)]);
      handleApplyStylePreset(imported);
    },
    [handleApplyStylePreset]
  );

  // Switch between 3 candidate versions on a tile
  const handleSelectTileCandidate = useCallback((key: string, candidateId: string) => {
    setTiles((prev) => {
      const tile = prev[key];
      if (!tile) return prev;
      const found = tile.candidates.find((c) => c.id === candidateId);
      if (!found) return prev;
      return {
        ...prev,
        [key]: {
          ...tile,
          imageDataUrl: found.imageDataUrl,
          activeCandidateId: found.id,
          engine: found.engine,
        },
      };
    });
  }, []);

  const handleDeleteTile = useCallback(
    (key: string) => {
      terminateTask(key, { notifyServer: true });
      setQueuedSlotKeys((prev) => prev.filter((k) => k !== key));
      setTiles((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setSelectedCoordKey((cur) => (cur === key ? null : cur));
    },
    [terminateTask]
  );

  // Priority Batch Queue Scheduler (runs slots with highest neighbor count first, respects maxConcurrency)
  useEffect(() => {
    if (!isQueueRunning) return;

    // Filter out already generated or currently running keys
    const remaining = queuedSlotKeys.filter(
      (k) => !activeRunningKeys.includes(k) && tiles[k]?.status !== 'generated'
    );

    if (remaining.length === 0) {
      if (activeRunningKeys.length === 0) {
        setIsQueueRunning(false);
        setQueuedSlotKeys([]);
        showToast('批量扩图队列已全部完成');
      }
      return;
    }

    const availableSlots = maxConcurrency - activeRunningKeys.length;
    if (availableSlots <= 0) return;

    // Rank remaining queued keys by known neighbor count descending (先补夹角、再扩单边)
    const ranked = remaining
      .map((key) => {
        const slot = expansionSlots.find((s) => s.key === key);
        return {
          key,
          slot,
          score: slot ? slot.cardinalNeighborCount * 10 + slot.neighbors.length : -1,
        };
      })
      .filter((item) => item.slot !== undefined)
      .sort((a, b) => b.score - a.score);

    if (ranked.length === 0) {
      if (activeRunningKeys.length === 0) {
        setIsQueueRunning(false);
      }
      return;
    }

    const nextBatch = ranked.slice(0, availableSlots);
    const launchedKeys = new Set(nextBatch.map((b) => b.key));
    setQueuedSlotKeys((prev) => prev.filter((k) => !launchedKeys.has(k)));

    for (const item of nextBatch) {
      if (item.slot) {
        void handleGenerateSlot(item.slot.col, item.slot.row);
      }
    }
  }, [
    isQueueRunning,
    queuedSlotKeys,
    activeRunningKeys,
    maxConcurrency,
    expansionSlots,
    tiles,
    handleGenerateSlot,
    showToast,
  ]);

  // Unified History Push for Regions / Points / Props
  const pushSnapshot = useCallback((next: AnnotationSnapshot) => {
    setHistory((prev) => ({
      past: [...prev.past.slice(-49), prev.present],
      present: next,
      future: [],
    }));
  }, []);

  const handleCommitRegion = useCallback(
    (shapeType: 'rect' | 'polygon' | 'freehand', pts: Point[]) => {
      if (pts.length < 3) return;
      const layerMeta = LAYER_MAP[activeLayerId];
      const existingCount = regions.filter((r) => r.layerId === activeLayerId).length;
      const tileKey = findOwningTileKey(pts, tiles, metrics);

      const newRegion: AnnotationRegion = {
        id: `reg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uuid: createUuid(),
        layerId: activeLayerId,
        shapeType,
        points: pts,
        name: `${layerMeta.name}_${String(existingCount + 1).padStart(2, '0')}`,
        tag: activeLayerId === 'triggers' ? 'Spirit_Zone' : layerMeta.englishKey,
        customId: '',
        pivotY: getPolygonMaxY(pts),
        tileKey,
        createdAt: Date.now(),
      };

      pushSnapshot({
        ...history.present,
        regions: [...regions, newRegion],
      });
      setSelectedRegionId(newRegion.id);
      setSelectedPointId(null);
      setSelectedPropId(null);
    },
    [activeLayerId, regions, tiles, metrics, history.present, pushSnapshot]
  );

  const handlePlacePoint = useCallback(
    (pt: Point) => {
      const tileKey = findOwningTileKeyForPoint(pt, tiles, metrics);
      const count = points.length + 1;
      const newPoint: InteractivePoint = {
        id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uuid: createUuid(),
        layerId: 'triggers',
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        name: `点位_${String(count).padStart(2, '0')}`,
        tag: defaultPointTag.trim() || 'Waypoint',
        customId: `ID_${String(count).padStart(2, '0')}`,
        tileKey,
        createdAt: Date.now(),
      };

      setActiveLayerId('triggers');
      setLayerVisibility((prev) => ({ ...prev, triggers: true }));
      pushSnapshot({
        ...history.present,
        points: [...points, newPoint],
      });
      setSelectedPointId(newPoint.id);
      setSelectedRegionId(null);
      setSelectedPropId(null);
    },
    [tiles, metrics, points, defaultPointTag, history.present, pushSnapshot]
  );

  const handleUpdateRegion = useCallback(
    (id: string, patch: Partial<AnnotationRegion>) => {
      setHistory((prev) => ({
        ...prev,
        present: {
          ...prev.present,
          regions: prev.present.regions.map((r) => (r.id === id ? { ...r, ...patch } : r)),
        },
      }));
    },
    []
  );

  const handleUpdatePoint = useCallback(
    (id: string, patch: Partial<InteractivePoint>) => {
      setHistory((prev) => ({
        ...prev,
        present: {
          ...prev.present,
          points: prev.present.points.map((p) => (p.id === id ? { ...p, ...patch } : p)),
        },
      }));
    },
    []
  );

  const handleUpdateProp = useCallback((id: string, patch: Partial<ExtractedProp>) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        props: prev.present.props.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      },
    }));
  }, []);

  const handleDeleteRegion = useCallback(
    (id: string) => {
      pushSnapshot({
        ...history.present,
        regions: regions.filter((r) => r.id !== id),
      });
      setSelectedRegionId((cur) => (cur === id ? null : cur));
    },
    [history.present, regions, pushSnapshot]
  );

  const handleDeletePoint = useCallback(
    (id: string) => {
      pushSnapshot({
        ...history.present,
        points: points.filter((p) => p.id !== id),
      });
      setSelectedPointId((cur) => (cur === id ? null : cur));
    },
    [history.present, points, pushSnapshot]
  );

  const handleDeleteProp = useCallback(
    (id: string) => {
      pushSnapshot({
        ...history.present,
        props: props.filter((p) => p.id !== id),
      });
      setSelectedPropId((cur) => (cur === id ? null : cur));
    },
    [history.present, props, pushSnapshot]
  );

  // Extract Transparent Prop from an Occlusion / Topmost Polygon Region
  const handleExtractPropFromRegion = useCallback(
    async (regionId: string) => {
      const reg = regions.find((r) => r.id === regionId);
      if (!reg) return;
      setIsProcessingProp(true);
      try {
        const extracted = await extractPropFromStitchedMap(
          reg.points,
          tiles,
          metrics,
          inpaintPatches
        );
        const newProp: ExtractedProp = {
          id: `prop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          uuid: createUuid(),
          name: `${reg.name}_物件`,
          sourceRegionId: reg.id,
          imageDataUrl: extracted.imageDataUrl,
          x: extracted.x,
          y: extracted.y,
          width: extracted.width,
          height: extracted.height,
          pivotY: typeof reg.pivotY === 'number' ? reg.pivotY : extracted.pivotY,
          tileKey: reg.tileKey,
          createdAt: Date.now(),
        };
        pushSnapshot({
          ...history.present,
          props: [...props, newProp],
        });
        setSelectedPropId(newProp.id);
        setSelectedRegionId(null);
        showToast(`已剥离透明背景独立物件「${newProp.name}」，可导出至 Unity Y-Sort 层`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '裁切独立物件失败');
      } finally {
        setIsProcessingProp(false);
      }
    },
    [regions, tiles, metrics, inpaintPatches, history.present, props, pushSnapshot, showToast]
  );

  // AI Ground Hole Inpaint beneath an Extracted Prop
  const handleInpaintPropHole = useCallback(
    async (propId: string) => {
      const prop = props.find((p) => p.id === propId);
      if (!prop) return;
      const sourceReg = regions.find((r) => r.id === prop.sourceRegionId);
      const polyPoints: Point[] = sourceReg
        ? sourceReg.points
        : [
            { x: prop.x, y: prop.y },
            { x: prop.x + prop.width, y: prop.y },
            { x: prop.x + prop.width, y: prop.y + prop.height },
            { x: prop.x, y: prop.y + prop.height },
          ];

      terminateTask('prop_hole', { notifyServer: true });
      const taskId = createUuid();
      const controller = new AbortController();
      const normalizedBaseUrl = normalizeComfyBaseUrl(comfyConfig.baseUrl);
      activeTasksRef.current.set('prop_hole', {
        taskId,
        key: 'prop_hole',
        controller,
        engine: engineMode,
        baseUrl: engineMode === 'comfyui' ? normalizedBaseUrl : undefined,
        startedAt: Date.now(),
      });
      setIsProcessingProp(true);

      try {
        const crop = await buildLocalInpaintCrop(
          'polygon',
          [polyPoints],
          20,
          tilesRef.current,
          metrics,
          inpaintPatches,
          comfyConfig.sliceTo1024,
          Boolean(comfyConfig.invertMask)
        );

        if (!isTaskCurrent('prop_hole', taskId) || controller.signal.aborted) return;

        const res = await runLocalInpaint({
          engine: engineMode,
          taskId,
          referenceDataUrl: crop.referenceDataUrl,
          maskDataUrl: crop.maskDataUrl,
          positivePrompt: sanitizePromptText(
            `clean empty 2:1 isometric stone courtyard ground and grass floor without buildings or trees, ${positivePrompt}`
          ),
          negativePrompt: sanitizePromptText(
            `buildings, trees, pillars, shadows of removed objects, ${negativePrompt}`
          ),
          directionDescription: 'Remove foreground prop and fill clean seamless ground surface',
          comfyConfig: {
            ...comfyConfig,
            baseUrl: normalizedBaseUrl,
          },
          geminiConfig,
          signal: controller.signal,
          onPromptSubmitted: (promptId) => {
            const cur = activeTasksRef.current.get('prop_hole');
            if (cur && cur.taskId === taskId) cur.promptId = promptId;
          },
        });

        if (!isTaskCurrent('prop_hole', taskId) || controller.signal.aborted) return;

        const featheredPatchUrl = await applyFeatheredPatchMask(
          res.imageDataUrl,
          crop.softAlphaMaskCanvas
        );

        if (!isTaskCurrent('prop_hole', taskId) || controller.signal.aborted) return;

        const newPatch: InpaintPatch = {
          id: `patch_${Date.now()}`,
          uuid: createUuid(),
          x: crop.x,
          y: crop.y,
          width: crop.width,
          height: crop.height,
          imageDataUrl: featheredPatchUrl,
          prompt: `地表补底: ${prop.name}`,
          createdAt: Date.now(),
        };

        setInpaintPatches((prev) => [...prev, newPatch]);
        showToast(`已完成「${prop.name}」下方地表 AI 补底`);
      } catch (err) {
        if (isTaskCurrent('prop_hole', taskId) && !isAbortError(err, controller.signal)) {
          showToast(err instanceof Error ? err.message : '地表补底失败');
        }
      } finally {
        if (isTaskCurrent('prop_hole', taskId)) {
          activeTasksRef.current.delete('prop_hole');
          setIsProcessingProp(false);
        }
      }
    },
    [
      props,
      regions,
      metrics,
      inpaintPatches,
      comfyConfig,
      geminiConfig,
      engineMode,
      positivePrompt,
      negativePrompt,
      terminateTask,
      isTaskCurrent,
      showToast,
    ]
  );

  // Seam Brush Inpaint Execution & Cancellation
  const handleRunSeamInpaint = useCallback(async () => {
    if (inpaintStrokes.length === 0) return;

    terminateTask('seam_inpaint', { notifyServer: true });
    const taskId = createUuid();
    const controller = new AbortController();
    const normalizedBaseUrl = normalizeComfyBaseUrl(comfyConfig.baseUrl);
    activeTasksRef.current.set('seam_inpaint', {
      taskId,
      key: 'seam_inpaint',
      controller,
      engine: engineMode,
      baseUrl: engineMode === 'comfyui' ? normalizedBaseUrl : undefined,
      startedAt: Date.now(),
    });
    setIsRunningSeamInpaint(true);

    try {
      const crop = await buildLocalInpaintCrop(
        'brush',
        inpaintStrokes,
        brushRadius,
        tilesRef.current,
        metrics,
        inpaintPatches,
        comfyConfig.sliceTo1024,
        Boolean(comfyConfig.invertMask)
      );

      if (!isTaskCurrent('seam_inpaint', taskId) || controller.signal.aborted) return;

      const res = await runLocalInpaint({
        engine: engineMode,
        taskId,
        referenceDataUrl: crop.referenceDataUrl,
        maskDataUrl: crop.maskDataUrl,
        positivePrompt: sanitizePromptText(`${inpaintPrompt}, ${directionGuidePrompt}, ${positivePrompt}`),
        negativePrompt: sanitizePromptText(negativePrompt),
        directionDescription: 'Seamless local seam repair blending both sides naturally',
        comfyConfig: {
          ...comfyConfig,
          baseUrl: normalizedBaseUrl,
        },
        geminiConfig,
        signal: controller.signal,
        onPromptSubmitted: (promptId) => {
          const cur = activeTasksRef.current.get('seam_inpaint');
          if (cur && cur.taskId === taskId) cur.promptId = promptId;
        },
      });

      if (!isTaskCurrent('seam_inpaint', taskId) || controller.signal.aborted) return;

      const featheredUrl = await applyFeatheredPatchMask(
        res.imageDataUrl,
        crop.softAlphaMaskCanvas
      );

      if (!isTaskCurrent('seam_inpaint', taskId) || controller.signal.aborted) return;

      const newPatch: InpaintPatch = {
        id: `seam_${Date.now()}`,
        uuid: createUuid(),
        x: crop.x,
        y: crop.y,
        width: crop.width,
        height: crop.height,
        imageDataUrl: featheredUrl,
        prompt: inpaintPrompt,
        createdAt: Date.now(),
      };

      setInpaintPatches((prev) => [...prev, newPatch]);
      setInpaintStrokes([]);
      showToast('跨缝局部重绘完成，已自动羽化贴回画布');
    } catch (err) {
      if (isTaskCurrent('seam_inpaint', taskId) && !isAbortError(err, controller.signal)) {
        showToast(err instanceof Error ? err.message : '跨缝重绘失败');
      }
    } finally {
      if (isTaskCurrent('seam_inpaint', taskId)) {
        activeTasksRef.current.delete('seam_inpaint');
        setIsRunningSeamInpaint(false);
      }
    }
  }, [
    inpaintStrokes,
    brushRadius,
    metrics,
    inpaintPatches,
    comfyConfig,
    geminiConfig,
    engineMode,
    inpaintPrompt,
    directionGuidePrompt,
    positivePrompt,
    negativePrompt,
    terminateTask,
    isTaskCurrent,
    showToast,
  ]);

  const handleCancelSeamInpaint = useCallback(() => {
    terminateTask('seam_inpaint', { notifyServer: true });
    setIsRunningSeamInpaint(false);
    showToast('已中止跨缝局部重绘，可随时重新发起');
  }, [terminateTask, showToast]);

  // Project Save / Load (.project.json — supports v2 & v3 with automatic migration)
  const handleSaveProject = useCallback(() => {
    const snapshot: ProjectSnapshot = {
      format: 'iso_map_studio_project',
      version: '3.0.0',
      savedAt: new Date().toISOString(),
      tileDimensions,
      subdivisionMode,
      overlapX,
      overlapY,
      maxGridRadius,
      maxConcurrency,
      tiles,
      slotCustomPrompts,
      slotGuides,
      regions,
      points,
      props,
      inpaintPatches,
      engineMode,
      comfyConfig,
      geminiConfig,
      positivePrompt,
      directionGuidePrompt,
      negativePrompt,
      blendConfig,
      styleAnchorConfig,
      activeStylePresetId,
      customStylePresets,
    };
    downloadProjectSnapshot(JSON.stringify(snapshot));
    showToast('已保存完整工程状态 (.project.json · v3)');
  }, [
    tileDimensions,
    subdivisionMode,
    overlapX,
    overlapY,
    maxGridRadius,
    maxConcurrency,
    tiles,
    slotCustomPrompts,
    slotGuides,
    regions,
    points,
    props,
    inpaintPatches,
    engineMode,
    comfyConfig,
    geminiConfig,
    positivePrompt,
    directionGuidePrompt,
    negativePrompt,
    blendConfig,
    styleAnchorConfig,
    activeStylePresetId,
    customStylePresets,
    showToast,
  ]);

  const handleLoadProject = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const { snapshot: data, migratedFrom, warnings } = migrateAndValidateProjectSnapshot(
          parsed,
          DEFAULT_COMFYUI_CONFIG
        );
        abortAllActiveTasks();
        setTileDimensions(data.tileDimensions);
        setSubdivisionMode(data.subdivisionMode);
        setOverlapX(data.overlapX);
        setOverlapY(data.overlapY);
        if (data.maxConcurrency) setMaxConcurrency(data.maxConcurrency);
        setTiles(data.tiles);
        setSlotCustomPrompts(data.slotCustomPrompts || {});
        setSlotGuides(data.slotGuides || {});
        setHistory({
          past: [],
          present: {
            regions: data.regions || [],
            points: data.points || [],
            props: data.props || [],
          },
          future: [],
        });
        setInpaintPatches(data.inpaintPatches || []);
        setInpaintStrokes([]);
        if (data.engineMode) setEngineMode(data.engineMode);
        if (data.comfyConfig) setComfyConfig(data.comfyConfig);
        if (data.geminiConfig) setGeminiConfig(data.geminiConfig);
        if (data.positivePrompt) setPositivePrompt(data.positivePrompt);
        if (typeof data.directionGuidePrompt === 'string') {
          setDirectionGuidePrompt(data.directionGuidePrompt);
        }
        if (data.negativePrompt) setNegativePrompt(data.negativePrompt);
        if (data.blendConfig) setBlendConfig(data.blendConfig);
        if (data.styleAnchorConfig) setStyleAnchorConfig(data.styleAnchorConfig);
        if (data.activeStylePresetId) setActiveStylePresetId(data.activeStylePresetId);
        if (Array.isArray(data.customStylePresets)) {
          setCustomStylePresets(data.customStylePresets);
        }
        setSelectedCoordKey(tileCoordKey(0, 0));
        setResetFitCounter((c) => c + 1);
        const extraNote =
          warnings.length > 0
            ? `（${warnings[0]}）`
            : migratedFrom
              ? `（已从 ${migratedFrom} 自动兼容迁移）`
              : '';
        showToast(`已成功恢复工程存档（${Object.keys(data.tiles).length} 分块）${extraNote}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载工程存档失败');
      }
    },
    [abortAllActiveTasks, showToast]
  );

  // Undo / Redo / Polygon Close
  const handleClosePolygonDraft = useCallback(() => {
    if (polygonDraft.length >= 3) {
      handleCommitRegion('polygon', polygonDraft);
      setPolygonDraft([]);
    }
  }, [polygonDraft, handleCommitRegion]);

  const handleUndo = useCallback(() => {
    if (polygonDraft.length > 0) {
      setPolygonDraft((prev) => prev.slice(0, -1));
      return;
    }
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
  }, [polygonDraft.length]);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, []);

  // Full Keyboard Shortcut Suite (with Modal Guard — fixes Bug #10)
  const isAnyModalOpen = isExportModalOpen || pendingReplaceCenter !== null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isAnyModalOpen) return;

      const isTyping =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement;
      if (isTyping) return;

      // Ctrl+Z / Cmd+Z
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Ctrl+Y / Cmd+Shift+Z
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // H: Hide/Show expansion cards & badges
      if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setHideCards((v) => !v);
        return;
      }

      // Tab: Cycle view mode (整图 / 地表 / 物件 / 黑层 / 白层)
      if (e.key === 'Tab') {
        e.preventDefault();
        setViewMode((cur) => {
          const idx = VIEW_MODE_ORDER.indexOf(cur);
          return VIEW_MODE_ORDER[(idx + 1) % VIEW_MODE_ORDER.length];
        });
        return;
      }

      // 1-5: Switch 5 layers
      if (['1', '2', '3', '4', '5'].includes(e.key) && !e.ctrlKey && !e.metaKey) {
        const layer = LAYER_CONFIGS[Number(e.key) - 1];
        if (layer) {
          e.preventDefault();
          setActiveLayerId(layer.id);
          setLayerVisibility((prev) => ({ ...prev, [layer.id]: true }));
        }
        return;
      }

      // C: Close active polygon
      if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) {
        if (activeTool === 'polygon' && polygonDraft.length >= 3) {
          e.preventDefault();
          handleClosePolygonDraft();
        }
        return;
      }

      // Escape: Cancel polygon or exit continuity guide mode
      if (e.key === 'Escape') {
        if (isDrawingGuide) setIsDrawingGuide(false);
        if (polygonDraft.length > 0) setPolygonDraft([]);
        return;
      }

      // Delete / Backspace: Delete selected item
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedRegionId) {
          e.preventDefault();
          handleDeleteRegion(selectedRegionId);
        } else if (selectedPointId) {
          e.preventDefault();
          handleDeletePoint(selectedPointId);
        } else if (selectedPropId) {
          e.preventDefault();
          handleDeleteProp(selectedPropId);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isAnyModalOpen,
    activeTool,
    polygonDraft.length,
    isDrawingGuide,
    selectedRegionId,
    selectedPointId,
    selectedPropId,
    handleUndo,
    handleRedo,
    handleClosePolygonDraft,
    handleDeleteRegion,
    handleDeletePoint,
    handleDeleteProp,
  ]);

  const handleToggleQueueSlot = useCallback((key: string) => {
    setQueuedSlotKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0B0F17] text-slate-100">
      <TopToolbar
        subdivisionMode={subdivisionMode}
        onChangeSubdivisionMode={handleChangeSubdivisionMode}
        overlapX={overlapX}
        overlapY={overlapY}
        onChangeOverlapX={handleChangeOverlapX}
        onChangeOverlapY={handleChangeOverlapY}
        metrics={metrics}
        hasTiles={generatedTileCount > 0}
        tileCount={generatedTileCount}
        onImportCenterImage={handleImportCenterImage}
        onLoadSampleImage={handleLoadSampleImage}
        onSaveProject={handleSaveProject}
        onLoadProject={handleLoadProject}
        onOpenExportModal={() => setIsExportModalOpen(true)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftAnnotationPanel
          activeTool={activeTool}
          onChangeTool={(tool) => {
            if (tool !== 'polygon') setPolygonDraft([]);
            setIsDrawingGuide(false);
            setActiveTool(tool);
          }}
          activeLayerId={activeLayerId}
          onChangeLayer={(layerId) => {
            setActiveLayerId(layerId);
            setLayerVisibility((prev) => ({ ...prev, [layerId]: true }));
          }}
          layerVisibility={layerVisibility}
          onToggleLayerVisibility={(layerId) =>
            setLayerVisibility((prev) => ({ ...prev, [layerId]: !prev[layerId] }))
          }
          isolatedLayerId={isolatedLayerId}
          onToggleIsolateLayer={(layerId) =>
            setIsolatedLayerId((prev) => (prev === layerId ? null : layerId))
          }
          regions={regions}
          points={points}
          props={props}
          selectedRegionId={selectedRegionId}
          selectedPointId={selectedPointId}
          selectedPropId={selectedPropId}
          onSelectRegion={(id) => {
            setSelectedRegionId(id);
            if (id) {
              setSelectedPointId(null);
              setSelectedPropId(null);
            }
          }}
          onSelectPoint={(id) => {
            setSelectedPointId(id);
            if (id) {
              setSelectedRegionId(null);
              setSelectedPropId(null);
            }
          }}
          onSelectProp={(id) => {
            setSelectedPropId(id);
            if (id) {
              setSelectedRegionId(null);
              setSelectedPointId(null);
            }
          }}
          onUpdateRegion={handleUpdateRegion}
          onUpdatePoint={handleUpdatePoint}
          onUpdateProp={handleUpdateProp}
          onDeleteRegion={handleDeleteRegion}
          onDeletePoint={handleDeletePoint}
          onDeleteProp={handleDeleteProp}
          onExtractPropFromRegion={handleExtractPropFromRegion}
          onInpaintPropHole={handleInpaintPropHole}
          isProcessingProp={isProcessingProp}
          defaultPointTag={defaultPointTag}
          onChangeDefaultPointTag={setDefaultPointTag}
          brushRadius={brushRadius}
          onChangeBrushRadius={setBrushRadius}
          inpaintPrompt={inpaintPrompt}
          onChangeInpaintPrompt={setInpaintPrompt}
          hasInpaintStrokes={inpaintStrokes.length > 0}
          isRunningSeamInpaint={isRunningSeamInpaint}
          onRunSeamInpaint={handleRunSeamInpaint}
          onCancelSeamInpaint={handleCancelSeamInpaint}
          onClearInpaintStrokes={() => setInpaintStrokes([])}
          canUndo={history.past.length > 0 || polygonDraft.length > 0}
          canRedo={history.future.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          polygonDraftCount={polygonDraft.length}
          onClosePolygonDraft={handleClosePolygonDraft}
          onCancelDraft={() => setPolygonDraft([])}
        />

        <MapCanvas
          sampleImageUrl={SAMPLE_TILE_IMAGE_URL}
          tiles={tiles}
          expansionSlots={expansionSlots}
          metrics={metrics}
          overlapX={overlapX}
          overlapY={overlapY}
          blendConfig={blendConfig}
          selectedCoordKey={selectedCoordKey}
          queuedSlotKeys={queuedSlotKeys}
          onSelectCoord={(key) => {
            setSelectedCoordKey(key);
            setRightTab('tile');
          }}
          onToggleQueueSlot={handleToggleQueueSlot}
          onTriggerGenerateSlot={handleGenerateSlot}
          onCancelTileGeneration={handleCancelTileGeneration}
          onRemoveErrorTile={handleDeleteTile}
          onManualImportTile={handleManualImportTile}
          onImportCenterImage={handleImportCenterImage}
          onLoadSampleImage={handleLoadSampleImage}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          hideCards={hideCards}
          onToggleHideCards={() => setHideCards((v) => !v)}
          compositePreview={compositePreview}
          resetFitCounter={resetFitCounter}
          isDrawingGuide={isDrawingGuide}
          activeGuideKind={activeGuideKind}
          slotGuides={slotGuides}
          onAddSlotGuide={(slotKey, guide) =>
            setSlotGuides((prev) => ({
              ...prev,
              [slotKey]: [...(prev[slotKey] || []), guide],
            }))
          }
          brushRadius={brushRadius}
          inpaintStrokes={inpaintStrokes}
          onAddInpaintStroke={(stroke) => setInpaintStrokes((prev) => [...prev, stroke])}
          inpaintPatches={inpaintPatches}
          activeTool={activeTool}
          activeLayerId={activeLayerId}
          layerVisibility={layerVisibility}
          isolatedLayerId={isolatedLayerId}
          regions={regions}
          points={points}
          props={props}
          selectedRegionId={selectedRegionId}
          selectedPointId={selectedPointId}
          selectedPropId={selectedPropId}
          onSelectRegion={(id) => {
            setSelectedRegionId(id);
            if (id) {
              setSelectedPointId(null);
              setSelectedPropId(null);
            }
          }}
          onSelectPoint={(id) => {
            setSelectedPointId(id);
            if (id) {
              setSelectedRegionId(null);
              setSelectedPropId(null);
            }
          }}
          onSelectProp={(id) => {
            setSelectedPropId(id);
            if (id) {
              setSelectedRegionId(null);
              setSelectedPointId(null);
            }
          }}
          onCommitRegion={handleCommitRegion}
          onPlacePoint={handlePlacePoint}
          onUpdateRegionPivotY={(id, pivotY) => handleUpdateRegion(id, { pivotY })}
          onUpdatePropPivotY={(id, pivotY) => handleUpdateProp(id, { pivotY })}
          polygonDraft={polygonDraft}
          onChangePolygonDraft={setPolygonDraft}
          onClosePolygonDraft={handleClosePolygonDraft}
        />

        <RightInspectorPanel
          activeTab={rightTab}
          onChangeTab={setRightTab}
          engineMode={engineMode}
          onChangeEngineMode={setEngineMode}
          positivePrompt={positivePrompt}
          directionGuidePrompt={directionGuidePrompt}
          negativePrompt={negativePrompt}
          onChangePositivePrompt={setPositivePrompt}
          onChangeDirectionGuidePrompt={setDirectionGuidePrompt}
          onChangeNegativePrompt={setNegativePrompt}
          comfyConfig={comfyConfig}
          onChangeComfyConfig={setComfyConfig}
          comfyConnectionStatus={comfyConnectionStatus}
          onTestComfyConnection={handleTestComfyConnection}
          geminiConfig={geminiConfig}
          onChangeGeminiConfig={setGeminiConfig}
          blendConfig={blendConfig}
          onChangeBlendConfig={setBlendConfig}
          onReapplyColorHarmonize={handleReapplyColorHarmonize}
          isReharmonizingTile={isReharmonizingTile}
          activeStylePresetId={activeStylePresetId}
          customStylePresets={customStylePresets}
          onApplyStylePreset={handleApplyStylePreset}
          onSaveCustomStylePreset={handleSaveCustomStylePreset}
          onDeleteCustomStylePreset={handleDeleteCustomStylePreset}
          onImportStylePreset={handleImportStylePreset}
          styleAnchorConfig={styleAnchorConfig}
          onChangeStyleAnchorConfig={setStyleAnchorConfig}
          maxConcurrency={maxConcurrency}
          onChangeMaxConcurrency={setMaxConcurrency}
          queuedSlotKeys={queuedSlotKeys}
          activeRunningKeys={activeRunningKeys}
          expansionSlots={expansionSlots}
          onToggleQueueSlot={handleToggleQueueSlot}
          onEnqueueAllFrontierSlots={() => {
            const allKeys = expansionSlots.map((s) => s.key);
            setQueuedSlotKeys((prev) => Array.from(new Set([...prev, ...allKeys])));
            showToast(`已将当前 ${allKeys.length} 个待扩槽位加入优先队列`);
          }}
          onStartQueue={() => {
            if (queuedSlotKeys.length > 0) {
              setIsQueueRunning(true);
              showToast('已启动邻边优先批量扩图队列');
            }
          }}
          onStopAllGeneration={() => {
            abortAllActiveTasks();
            setTiles((prev) => {
              const next: Record<string, MapTile> = {};
              for (const [k, t] of Object.entries(prev)) {
                if (t.status === 'generating') {
                  if (t.candidates.length > 0) {
                    next[k] = {
                      ...t,
                      status: 'generated',
                      imageDataUrl: t.candidates[0].imageDataUrl,
                      progressText: undefined,
                    };
                  }
                } else {
                  next[k] = t;
                }
              }
              return next;
            });
            showToast('已中止全部进行中的生成任务');
          }}
          onClearQueue={() => {
            setQueuedSlotKeys([]);
            setIsQueueRunning(false);
          }}
          isQueueRunning={isQueueRunning}
          selectedCoordKey={selectedCoordKey}
          onSelectCoord={(key) => {
            setSelectedCoordKey(key);
            setRightTab('tile');
          }}
          selectedTile={selectedTile}
          selectedSlot={selectedSlot}
          slotCustomPrompt={
            keepAppendAcrossSlots
              ? sharedAppendPrompt
              : selectedCoordKey
                ? slotCustomPrompts[selectedCoordKey] || ''
                : ''
          }
          onChangeSlotCustomPrompt={(key, val) => {
            if (keepAppendAcrossSlots) {
              setSharedAppendPrompt(val);
            }
            setSlotCustomPrompts((prev) => ({ ...prev, [key]: val }));
          }}
          keepAppendAcrossSlots={keepAppendAcrossSlots}
          onChangeKeepAppendAcrossSlots={(nextKeep) => {
            setKeepAppendAcrossSlots(nextKeep);
            if (nextKeep && selectedCoordKey && !sharedAppendPrompt.trim() && slotCustomPrompts[selectedCoordKey]) {
              setSharedAppendPrompt(slotCustomPrompts[selectedCoordKey]);
            }
          }}
          isDrawingGuide={isDrawingGuide}
          onToggleDrawingGuide={() => {
            setIsDrawingGuide((v) => !v);
            setActiveTool('pan');
          }}
          activeGuideKind={activeGuideKind}
          onChangeGuideKind={setActiveGuideKind}
          selectedSlotGuides={selectedCoordKey ? slotGuides[selectedCoordKey] || [] : []}
          onClearSelectedSlotGuides={() => {
            if (!selectedCoordKey) return;
            setSlotGuides((prev) => ({ ...prev, [selectedCoordKey]: [] }));
          }}
          compositePreview={compositePreview}
          isComputingComposite={isComputingComposite}
          onGenerateSelectedSlot={handleGenerateSlot}
          onCancelTileGeneration={handleCancelTileGeneration}
          onSelectTileCandidate={handleSelectTileCandidate}
          onManualImportTile={handleManualImportTile}
          onPullLatestComfyOutput={handlePullLatestComfyOutput}
          isPullingComfyOutput={isPullingComfyOutput}
          onDeleteTile={handleDeleteTile}
        />
      </div>

      {/* Unity Incremental Export Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        tiles={tiles}
        regions={regions}
        points={points}
        props={props}
        inpaintPatches={inpaintPatches}
        metrics={metrics}
        overlapX={overlapX}
        overlapY={overlapY}
        blendConfig={blendConfig}
        onExportSuccess={showToast}
      />

      {/* In-App Confirmation Modal for Replacing Existing Center Image */}
      <ConfirmModal
        isOpen={pendingReplaceCenter !== null}
        title="确认替换中心主图并重置画布？"
        description={`当前画布包含 ${Object.keys(tiles).length} 个分块、${regions.length} 个标注区域、${points.length} 个交互点位与 ${props.length} 个独立物件。导入新中心主图「${pendingReplaceCenter?.sourceLabel || ''}」将清空上述内容并重新适配画布（如需保留进度，建议先点击顶部“保存状态”）。`}
        confirmLabel="确认清空并导入"
        onCancel={() => setPendingReplaceCenter(null)}
        onConfirm={() => {
          if (pendingReplaceCenter) {
            commitFreshCenterImage(
              pendingReplaceCenter.dataUrl,
              pendingReplaceCenter.width,
              pendingReplaceCenter.height,
              pendingReplaceCenter.sourceLabel
            );
          }
          setPendingReplaceCenter(null);
        }}
      />

      {/* Quiet Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-16 right-[364px] z-50 max-w-md px-3.5 py-2.5 rounded-lg bg-[#161E2E] border border-slate-700 text-xs text-slate-100 shadow-xl">
          {toastMessage}
        </div>
      )}
    </div>
  );
}
