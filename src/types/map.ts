export type EngineMode = 'comfyui' | 'gemini';

export type SubdivisionMode = 4 | 8 | 12;

export type CanvasViewMode = 'full' | 'ground' | 'props' | 'mask_black' | 'mask_white';

export type TileDirection = 'up' | 'down' | 'left' | 'right';

export type TileStatus = 'generated' | 'generating' | 'error';

export type LayerId = 'occlusion' | 'collision' | 'adjustment' | 'topmost' | 'triggers';

export type DrawTool =
  | 'pan'
  | 'select'
  | 'rect'
  | 'polygon'
  | 'freehand'
  | 'point'
  | 'inpaint';

export type RegionShapeType = 'rect' | 'polygon' | 'freehand';

export type GuideKind = 'road' | 'water' | 'wall';

export interface Point {
  x: number;
  y: number;
}

export interface GridCoord {
  col: number;
  row: number;
}

export type VramProfileId = 'low_8gb' | 'standard_12gb' | 'high_24gb' | 'native' | 'custom';
export type AlignmentStep = 8 | 16 | 32 | 64;

export interface InferenceSizeConfig {
  vramProfile: VramProfileId;
  maxEdgePx: number;
  alignmentStep: AlignmentStep;
  padContextMinRatio?: number;
  padContextMaxRatio?: number;
}

export const VRAM_PROFILES: Record<
  Exclude<VramProfileId, 'custom'>,
  { label: string; maxEdgePx: number; desc: string }
> = {
  low_8gb: { label: '低显存 (8GB)', maxEdgePx: 768, desc: '长边 ≤ 768px，稳妥防 OOM' },
  standard_12gb: { label: '标准 (12GB)', maxEdgePx: 1024, desc: '长边 ≤ 1024px，画质与速度均衡' },
  high_24gb: { label: '高画质 (24GB+)', maxEdgePx: 1536, desc: '长边 ≤ 1536px，保留高频纹理细节' },
  native: { label: '原图尺寸', maxEdgePx: 4096, desc: '不降采样，仅按步长对齐' },
};

export const DEFAULT_INFERENCE_SIZE_CONFIG: InferenceSizeConfig = {
  vramProfile: 'standard_12gb',
  maxEdgePx: 1024,
  alignmentStep: 8,
  padContextMinRatio: 0.45,
  padContextMaxRatio: 0.65,
};

export type FeatherCurveMode = 'linear' | 'smoothstep';

export interface TileBlendConfig {
  featherEnabled: boolean;
  featherCurve: FeatherCurveMode;
  overlapProtectRatio: number; // 0..0.5 portion of overlap kept 100% untouched for original inner tile
  colorMatchEnabled: boolean;
  luminanceStrength: number; // 0..1
  chromaStrength: number; // 0..1
  clampGainMin: number;
  clampGainMax: number;
}

export const DEFAULT_TILE_BLEND_CONFIG: TileBlendConfig = {
  featherEnabled: true,
  featherCurve: 'smoothstep',
  overlapProtectRatio: 0.2,
  colorMatchEnabled: true,
  luminanceStrength: 0.65,
  chromaStrength: 0.5,
  clampGainMin: 0.78,
  clampGainMax: 1.28,
};

export type StyleReferenceSource =
  | 'center_tile'
  | 'nearest_neighbor'
  | 'custom_anchor'
  | 'disabled';

export interface StyleAnchorConfig {
  source: StyleReferenceSource;
  customAnchorDataUrl?: string;
  maxAnchorEdgePx: number;
  driftGuardEnabled: boolean;
}

export const DEFAULT_STYLE_ANCHOR_CONFIG: StyleAnchorConfig = {
  source: 'center_tile',
  maxAnchorEdgePx: 1024,
  driftGuardEnabled: true,
};

export interface StylePreset {
  id: string;
  name: string;
  builtIn?: boolean;
  perspectiveTag: string;
  globalPositive: string;
  directionGuide: string;
  globalNegative: string;
  guideSemantics?: Partial<Record<GuideKind, string>>;
  recommendedBlend?: Partial<TileBlendConfig>;
  recommendedAlignment?: AlignmentStep;
}

export type NegativePromptSupport = 'native_text' | 'zeroed_conditioning' | 'unsupported';

export type DimensionControlMode = 'auto' | 'force_inject' | 'workflow_managed';

export interface DetectedDimensionTarget {
  nodeId: string;
  classType: string;
  widthKey: string;
  heightKey: string;
  isWidthLinked: boolean;
  isHeightLinked: boolean;
}

export interface WorkflowMatchedField {
  nodeId?: string;
  classType?: string;
  source: 'manual' | 'auto' | 'missing';
}

export interface WorkflowCapabilityReport {
  valid: boolean;
  parseError?: string;
  architectureHint: 'sdxl_inpaint' | 'flux_reference' | 'pad_outpaint' | 'generic';
  matchedCount: number;
  matchedFields: {
    image: WorkflowMatchedField;
    mask: WorkflowMatchedField;
    styleImage: WorkflowMatchedField;
    positivePrompt: WorkflowMatchedField;
    negativePrompt: WorkflowMatchedField;
    output: WorkflowMatchedField;
    seed: WorkflowMatchedField;
  };
  hasPadOutpaintNode: boolean;
  padNodeIds: string[];
  hasMaskNode: boolean;
  hasStyleReferenceNode: boolean;
  hasReferenceLatentNode: boolean;
  negativePromptSupport: NegativePromptSupport;
  negativeSupportReason?: string;
  dimensionTargets: DetectedDimensionTarget[];
  warnings: string[];
}

export interface TileExecutionDiagnostics {
  timestamp: number;
  engine: EngineMode;
  modeLabel: string;
  uploadWidth: number;
  uploadHeight: number;
  targetWidth: number;
  targetHeight: number;
  alignmentStep: AlignmentStep;
  promptId?: string;
  resolvedOutputNodeId?: string;
  injectedNodes: string[];
  warnings: string[];
  colorMatchDelta?: {
    lumaShift: number;
    lumaGain: number;
    aShift: number;
    bShift: number;
    sampledPixels: number;
  };
  errorMessage?: string;
}

export interface TileCandidate {
  id: string;
  imageDataUrl: string;
  rawImageDataUrl?: string;
  engine: EngineMode | 'imported';
  prompt?: string;
  colorMatchApplied?: boolean;
  createdAt: number;
}

export interface MapTile {
  key: string; // e.g. "0,0"
  uuid: string;
  col: number;
  row: number;
  isCenterTile?: boolean;
  locked?: boolean;
  imageDataUrl: string;
  width: number;
  height: number;
  engine: EngineMode | 'imported';
  prompt?: string;
  customPrompt?: string;
  createdAt: number;
  status: TileStatus;
  errorMessage?: string;
  progressText?: string;
  candidates: TileCandidate[];
  activeCandidateId?: string;
  lastDiagnostics?: TileExecutionDiagnostics;
}

export interface NeighborAnchor {
  side: TileDirection | 'corner';
  fromTileKey: string;
  fromCol: number;
  fromRow: number;
  pixelsX: number;
  pixelsY: number;
  percent: number;
}

export interface ExpansionSlot {
  key: string;
  col: number;
  row: number;
  neighbors: NeighborAnchor[];
  cardinalNeighborCount: number;
  primaryDirection: TileDirection;
  outpaintDirections: TileDirection[];
  expansionLabel: string;
}

export interface ContinuityGuideLine {
  id: string;
  kind: GuideKind;
  points: Point[]; // Local coordinates inside slot (0..slotWidth, 0..slotHeight)
}

export interface ComfyPadContextPayload {
  sourceDataUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  direction: TileDirection;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  totalWidth: number;
  totalHeight: number;
  cropNormX: number;
  cropNormY: number;
  cropNormW: number;
  cropNormH: number;
}

export interface OverlapCompositeResult {
  referenceDataUrl: string;
  comfyInpaintReferenceDataUrl: string;
  comfyPadContext?: ComfyPadContextPayload;
  centerStyleReferenceDataUrl?: string;
  styleReferenceLabel?: string;
  maskDataUrl: string;
  width: number;
  height: number;
  inferWidth: number;
  inferHeight: number;
  alignmentStep: AlignmentStep;
  anchors: NeighborAnchor[];
  primaryDirection: TileDirection;
  outpaintDirections: TileDirection[];
  expansionLabel: string;
  anchorSummary: string;
  maskLegend: string;
  maskInverted: boolean;
  directionDescription: string;
}

export interface ComfyUIConfig {
  baseUrl: string;
  workflowJson: string;
  imageNodeId: string;
  maskNodeId: string;
  styleImageNodeId?: string;
  positivePromptNodeId: string;
  negativePromptNodeId: string;
  outputNodeId: string;
  seedNodeId: string;
  dimensionNodeIds?: string; // Comma-separated manual override (e.g. "27,35"); blank = auto
  dimensionControlMode?: DimensionControlMode;
  sliceTo1024: boolean; // Legacy flag retained for backward compatibility
  inferenceSize?: InferenceSizeConfig;
  invertMask?: boolean;
  useLocalProxy?: boolean;
}

export type GeminiImageModel =
  | 'gemini-3.1-flash-lite-image'
  | 'gemini-nano-banana-3'
  | 'gemini-3-pro-image';

export interface GeminiConfig {
  model: GeminiImageModel;
  aspectRatio: string;
  imageSize: '1K' | '2K' | '4K';
}

export type ComfyConnectionState = 'idle' | 'testing' | 'connected' | 'error';

export interface ComfyConnectionStatus {
  state: ComfyConnectionState;
  ok: boolean;
  message: string;
  checkedUrl?: string;
  endpointUsed?: '/system_stats' | '/object_info';
  gpuName?: string;
  latencyMs?: number;
  checkedAt?: number;
}

export interface GenerationPayload {
  engine: EngineMode;
  taskId?: string;
  targetCol: number;
  targetRow: number;
  composite: OverlapCompositeResult;
  overlapXPercent: number;
  overlapYPercent: number;
  positivePrompt: string;
  negativePrompt: string;
  comfyConfig: ComfyUIConfig;
  geminiConfig: GeminiConfig;
  signal?: AbortSignal;
  onProgress?: (stageText: string) => void;
  onPromptSubmitted?: (promptId: string) => void;
}

export interface LocalInpaintPayload {
  engine: EngineMode;
  taskId?: string;
  referenceDataUrl: string;
  maskDataUrl: string;
  positivePrompt: string;
  negativePrompt: string;
  directionDescription: string;
  comfyConfig: ComfyUIConfig;
  geminiConfig: GeminiConfig;
  signal?: AbortSignal;
  onProgress?: (stageText: string) => void;
  onPromptSubmitted?: (promptId: string) => void;
}

export interface GenerationResult {
  imageDataUrl: string;
  engine: EngineMode;
  modelInfo?: string;
  promptId?: string;
  resolvedOutputNodeId?: string;
  usedFallbackOutputNode?: boolean;
  diagnostics?: TileExecutionDiagnostics;
}

export interface LayerMeta {
  id: LayerId;
  shortcut: string;
  name: string;
  englishKey: string;
  unitySortingLayer: string;
  unityColliderType: 'PolygonCollider2D' | 'TriggerZone' | 'SortingMarker';
  strokeColor: string;
  fillColor: string;
  dotColor: string;
  description: string;
}

export interface AnnotationRegion {
  id: string;
  uuid: string;
  layerId: LayerId;
  shapeType: RegionShapeType;
  points: Point[]; // World canvas pixel coords relative to (0,0) top-left
  name: string;
  tag?: string;
  customId?: string;
  pivotY?: number; // Bottom Y-Sort baseline in world canvas pixels
  tileKey: string | null;
  createdAt: number;
}

export interface InteractivePoint {
  id: string;
  uuid: string;
  layerId: 'triggers';
  x: number;
  y: number;
  name: string;
  tag: string;
  customId: string;
  tileKey: string | null;
  createdAt: number;
}

export interface ExtractedProp {
  id: string;
  uuid: string;
  name: string;
  sourceRegionId: string;
  imageDataUrl: string; // Transparent PNG
  x: number;
  y: number;
  width: number;
  height: number;
  pivotY: number; // World Y-Sort baseline
  tileKey: string | null;
  createdAt: number;
}

export interface InpaintPatch {
  id: string;
  uuid: string;
  x: number;
  y: number;
  width: number;
  height: number;
  imageDataUrl: string; // Feathered RGBA PNG overlay
  prompt: string;
  createdAt: number;
}

export interface AnnotationSnapshot {
  regions: AnnotationRegion[];
  points: InteractivePoint[];
  props: ExtractedProp[];
}

export interface ProjectSnapshot {
  format: 'chenjie_isometric_project' | 'iso_map_studio_project';
  version: '2.0.0' | '3.0.0';
  savedAt: string;
  tileDimensions: { width: number; height: number };
  subdivisionMode: SubdivisionMode;
  overlapX: number;
  overlapY: number;
  maxGridRadius: number;
  maxConcurrency: number;
  tiles: Record<string, MapTile>;
  slotCustomPrompts: Record<string, string>;
  slotGuides: Record<string, ContinuityGuideLine[]>;
  regions: AnnotationRegion[];
  points: InteractivePoint[];
  props: ExtractedProp[];
  inpaintPatches: InpaintPatch[];
  engineMode: EngineMode;
  comfyConfig: ComfyUIConfig;
  geminiConfig: GeminiConfig;
  positivePrompt: string;
  directionGuidePrompt?: string;
  negativePrompt: string;
  blendConfig?: TileBlendConfig;
  styleAnchorConfig?: StyleAnchorConfig;
  activeStylePresetId?: string;
  customStylePresets?: StylePreset[];
}

export const LAYER_CONFIGS: LayerMeta[] = [
  {
    id: 'occlusion',
    shortcut: '1',
    name: '遮挡层',
    englishKey: 'occlusion',
    unitySortingLayer: 'Occlusion',
    unityColliderType: 'TriggerZone',
    strokeColor: '#F59E0B',
    fillColor: 'rgba(245, 158, 11, 0.22)',
    dotColor: '#F59E0B',
    description: '屋檐、廊柱、古松等支持 Y-Sort 与独立剥离的前后遮挡区',
  },
  {
    id: 'collision',
    shortcut: '2',
    name: '碰撞层',
    englishKey: 'collision',
    unitySortingLayer: 'Collision',
    unityColliderType: 'PolygonCollider2D',
    strokeColor: '#EF4444',
    fillColor: 'rgba(239, 68, 68, 0.22)',
    dotColor: '#EF4444',
    description: '院墙、山石、水池等不可通行碰撞体（Unity Obstacle 寻路层）',
  },
  {
    id: 'adjustment',
    shortcut: '3',
    name: '调节层',
    englishKey: 'adjustment',
    unitySortingLayer: 'Adjustment',
    unityColliderType: 'TriggerZone',
    strokeColor: '#38BDF8',
    fillColor: 'rgba(56, 189, 248, 0.20)',
    dotColor: '#38BDF8',
    description: '台阶高程、光影氛围或渲染排序微调区域',
  },
  {
    id: 'topmost',
    shortcut: '4',
    name: '最上层',
    englishKey: 'topmost',
    unitySortingLayer: 'Topmost',
    unityColliderType: 'SortingMarker',
    strokeColor: '#A855F7',
    fillColor: 'rgba(168, 85, 247, 0.22)',
    dotColor: '#A855F7',
    description: '树冠顶枝、飞檐云雾等始终渲染在角色头顶的前景层',
  },
  {
    id: 'triggers',
    shortcut: '5',
    name: '交互/触发层',
    englishKey: 'triggers',
    unitySortingLayer: 'Triggers',
    unityColliderType: 'TriggerZone',
    strokeColor: '#10B981',
    fillColor: 'rgba(16, 185, 129, 0.20)',
    dotColor: '#10B981',
    description: '灵气浓郁区、山门传送点、NPC 站位与采集交互点位',
  },
];

export const LAYER_MAP: Record<LayerId, LayerMeta> = LAYER_CONFIGS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<LayerId, LayerMeta>
);

export const GUIDE_KIND_META: Record<
  GuideKind,
  { label: string; color: string; strokeColor: string }
> = {
  road: { label: '石板路径', color: '#D6B98C', strokeColor: '#F59E0B' },
  water: { label: '溪流水系', color: '#38BDF8', strokeColor: '#0EA5E9' },
  wall: { label: '院墙建筑', color: '#94A3B8', strokeColor: '#E2E8F0' },
};

export function tileCoordKey(col: number, row: number): string {
  return `${col},${row}`;
}

export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
