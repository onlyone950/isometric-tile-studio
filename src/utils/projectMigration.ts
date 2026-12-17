import {
  AlignmentStep,
  ComfyUIConfig,
  createUuid,
  DEFAULT_INFERENCE_SIZE_CONFIG,
  DEFAULT_STYLE_ANCHOR_CONFIG,
  DEFAULT_TILE_BLEND_CONFIG,
  InferenceSizeConfig,
  MapTile,
  ProjectSnapshot,
  StyleAnchorConfig,
  TileBlendConfig,
  VRAM_PROFILES,
} from '../types/map';

const VALID_ALIGNMENT_STEPS = new Set<number>([8, 16, 32, 64]);

export function resolveInferenceSizeConfig(comfyConfig: Partial<ComfyUIConfig> | undefined): InferenceSizeConfig {
  const existing = comfyConfig?.inferenceSize;
  if (existing && typeof existing === 'object') {
    const profile = existing.vramProfile || 'standard_12gb';
    const fallbackEdge =
      profile !== 'custom' && profile in VRAM_PROFILES
        ? VRAM_PROFILES[profile].maxEdgePx
        : 1024;
    const rawEdge = Number(existing.maxEdgePx);
    const maxEdgePx = Number.isFinite(rawEdge)
      ? Math.max(256, Math.min(4096, Math.round(rawEdge)))
      : fallbackEdge;
    const rawStep = Number(existing.alignmentStep);
    const alignmentStep: AlignmentStep = VALID_ALIGNMENT_STEPS.has(rawStep)
      ? (rawStep as AlignmentStep)
      : 8;
    return {
      vramProfile: profile,
      maxEdgePx,
      alignmentStep,
      padContextMinRatio:
        typeof existing.padContextMinRatio === 'number'
          ? Math.max(0.25, Math.min(0.6, existing.padContextMinRatio))
          : 0.45,
      padContextMaxRatio:
        typeof existing.padContextMaxRatio === 'number'
          ? Math.max(0.45, Math.min(0.8, existing.padContextMaxRatio))
          : 0.65,
    };
  }

  // Backward-compatible migration from legacy boolean sliceTo1024
  if (comfyConfig && comfyConfig.sliceTo1024 === false) {
    return {
      ...DEFAULT_INFERENCE_SIZE_CONFIG,
      vramProfile: 'native',
      maxEdgePx: VRAM_PROFILES.native.maxEdgePx,
    };
  }

  return { ...DEFAULT_INFERENCE_SIZE_CONFIG };
}

export function sanitizeTileBlendConfig(raw?: Partial<TileBlendConfig>): TileBlendConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TILE_BLEND_CONFIG };
  return {
    featherEnabled:
      typeof raw.featherEnabled === 'boolean'
        ? raw.featherEnabled
        : DEFAULT_TILE_BLEND_CONFIG.featherEnabled,
    featherCurve: raw.featherCurve === 'linear' ? 'linear' : 'smoothstep',
    overlapProtectRatio:
      typeof raw.overlapProtectRatio === 'number' && Number.isFinite(raw.overlapProtectRatio)
        ? Math.max(0, Math.min(0.5, raw.overlapProtectRatio))
        : DEFAULT_TILE_BLEND_CONFIG.overlapProtectRatio,
    colorMatchEnabled:
      typeof raw.colorMatchEnabled === 'boolean'
        ? raw.colorMatchEnabled
        : DEFAULT_TILE_BLEND_CONFIG.colorMatchEnabled,
    luminanceStrength:
      typeof raw.luminanceStrength === 'number' && Number.isFinite(raw.luminanceStrength)
        ? Math.max(0, Math.min(1, raw.luminanceStrength))
        : DEFAULT_TILE_BLEND_CONFIG.luminanceStrength,
    chromaStrength:
      typeof raw.chromaStrength === 'number' && Number.isFinite(raw.chromaStrength)
        ? Math.max(0, Math.min(1, raw.chromaStrength))
        : DEFAULT_TILE_BLEND_CONFIG.chromaStrength,
    clampGainMin:
      typeof raw.clampGainMin === 'number' && Number.isFinite(raw.clampGainMin)
        ? Math.max(0.5, Math.min(1, raw.clampGainMin))
        : DEFAULT_TILE_BLEND_CONFIG.clampGainMin,
    clampGainMax:
      typeof raw.clampGainMax === 'number' && Number.isFinite(raw.clampGainMax)
        ? Math.max(1, Math.min(2, raw.clampGainMax))
        : DEFAULT_TILE_BLEND_CONFIG.clampGainMax,
  };
}

export function sanitizeStyleAnchorConfig(raw?: Partial<StyleAnchorConfig>): StyleAnchorConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STYLE_ANCHOR_CONFIG };
  const validSources = new Set(['center_tile', 'nearest_neighbor', 'custom_anchor', 'disabled']);
  return {
    source: validSources.has(String(raw.source))
      ? (raw.source as StyleAnchorConfig['source'])
      : DEFAULT_STYLE_ANCHOR_CONFIG.source,
    customAnchorDataUrl:
      typeof raw.customAnchorDataUrl === 'string' && raw.customAnchorDataUrl.startsWith('data:image/')
        ? raw.customAnchorDataUrl
        : undefined,
    maxAnchorEdgePx:
      typeof raw.maxAnchorEdgePx === 'number' && Number.isFinite(raw.maxAnchorEdgePx)
        ? Math.max(256, Math.min(2048, Math.round(raw.maxAnchorEdgePx)))
        : DEFAULT_STYLE_ANCHOR_CONFIG.maxAnchorEdgePx,
    driftGuardEnabled:
      typeof raw.driftGuardEnabled === 'boolean'
        ? raw.driftGuardEnabled
        : DEFAULT_STYLE_ANCHOR_CONFIG.driftGuardEnabled,
  };
}

export interface ProjectMigrationResult {
  snapshot: ProjectSnapshot;
  migratedFrom?: string;
  warnings: string[];
}

/**
 * Validates, repairs, and migrates project archives across v2.0.0 ("chenjie_isometric_project")
 * and v3.0.0 ("iso_map_studio_project"), tolerating partially corrupted tiles instead of failing outright.
 */
export function migrateAndValidateProjectSnapshot(
  raw: unknown,
  defaultComfyConfig: ComfyUIConfig
): ProjectMigrationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('工程存档文件格式无效：根结构必须是 JSON 对象。');
  }

  const data = raw as Partial<ProjectSnapshot> & Record<string, unknown>;
  const acceptedFormats = new Set(['chenjie_isometric_project', 'iso_map_studio_project']);
  if (!acceptedFormats.has(String(data.format)) || !data.tiles || typeof data.tiles !== 'object') {
    throw new Error('无效的工程存档文件，请选择本工具导出的 .project.json');
  }

  const warnings: string[] = [];
  const rawVersion = typeof data.version === 'string' ? data.version : '2.0.0';
  const migratedFrom = rawVersion !== '3.0.0' ? `${String(data.format)}@${rawVersion}` : undefined;

  const cleanTiles: Record<string, MapTile> = {};
  for (const [key, value] of Object.entries(data.tiles as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') {
      warnings.push(`跳过损坏的分块记录 ${key}`);
      continue;
    }
    const t = value as Partial<MapTile>;
    const col = Number(t.col);
    const row = Number(t.row);
    if (!Number.isInteger(col) || !Number.isInteger(row)) {
      warnings.push(`跳过坐标无效的分块 ${key}`);
      continue;
    }
    const imageUrl = typeof t.imageDataUrl === 'string' ? t.imageDataUrl : '';
    const status = t.status === 'generated' && !imageUrl ? 'error' : t.status || 'generated';
    if (t.status === 'generated' && !imageUrl) {
      warnings.push(`分块 (${col}, ${row}) 缺失图像数据，已降级为错误状态`);
    }
    cleanTiles[key] = {
      key,
      uuid: typeof t.uuid === 'string' && t.uuid ? t.uuid : createUuid(),
      col,
      row,
      isCenterTile: Boolean(t.isCenterTile || (col === 0 && row === 0)),
      locked: typeof t.locked === 'boolean' ? t.locked : col === 0 && row === 0,
      imageDataUrl: imageUrl,
      width: Math.max(64, Math.round(Number(t.width) || 1344)),
      height: Math.max(64, Math.round(Number(t.height) || 768)),
      engine: t.engine === 'gemini' || t.engine === 'imported' ? t.engine : 'comfyui',
      prompt: typeof t.prompt === 'string' ? t.prompt : undefined,
      customPrompt: typeof t.customPrompt === 'string' ? t.customPrompt : undefined,
      createdAt: Number(t.createdAt) || Date.now(),
      status: status === 'generating' ? 'error' : status,
      errorMessage:
        status === 'generating'
          ? '上次保存时该分块仍在生成中，请重新发起生成'
          : typeof t.errorMessage === 'string'
            ? t.errorMessage
            : undefined,
      candidates: Array.isArray(t.candidates)
        ? t.candidates.filter((c) => c && typeof c.imageDataUrl === 'string' && c.imageDataUrl)
        : [],
      activeCandidateId: typeof t.activeCandidateId === 'string' ? t.activeCandidateId : undefined,
      lastDiagnostics: t.lastDiagnostics,
    };
  }

  const mergedComfy: ComfyUIConfig = {
    ...defaultComfyConfig,
    ...(data.comfyConfig && typeof data.comfyConfig === 'object' ? data.comfyConfig : {}),
  };
  mergedComfy.inferenceSize = resolveInferenceSizeConfig(mergedComfy);
  mergedComfy.sliceTo1024 = mergedComfy.inferenceSize.maxEdgePx <= 1024;

  const tileWidth = Math.max(64, Math.round(Number(data.tileDimensions?.width) || 1344));
  const tileHeight = Math.max(64, Math.round(Number(data.tileDimensions?.height) || 768));

  const snapshot: ProjectSnapshot = {
    format: 'iso_map_studio_project',
    version: '3.0.0',
    savedAt: typeof data.savedAt === 'string' ? data.savedAt : new Date().toISOString(),
    tileDimensions: { width: tileWidth, height: tileHeight },
    subdivisionMode:
      data.subdivisionMode === 4 || data.subdivisionMode === 8 || data.subdivisionMode === 12
        ? data.subdivisionMode
        : 4,
    overlapX:
      typeof data.overlapX === 'number' && Number.isFinite(data.overlapX)
        ? Math.max(0, Math.min(45, data.overlapX))
        : 15,
    overlapY:
      typeof data.overlapY === 'number' && Number.isFinite(data.overlapY)
        ? Math.max(0, Math.min(45, data.overlapY))
        : 10,
    maxGridRadius: Math.max(2, Math.min(16, Number(data.maxGridRadius) || 8)),
    maxConcurrency: data.maxConcurrency === 2 ? 2 : 1,
    tiles: cleanTiles,
    slotCustomPrompts:
      data.slotCustomPrompts && typeof data.slotCustomPrompts === 'object'
        ? data.slotCustomPrompts
        : {},
    slotGuides:
      data.slotGuides && typeof data.slotGuides === 'object' ? data.slotGuides : {},
    regions: Array.isArray(data.regions) ? data.regions : [],
    points: Array.isArray(data.points) ? data.points : [],
    props: Array.isArray(data.props) ? data.props : [],
    inpaintPatches: Array.isArray(data.inpaintPatches) ? data.inpaintPatches : [],
    engineMode: data.engineMode === 'gemini' ? 'gemini' : 'comfyui',
    comfyConfig: mergedComfy,
    geminiConfig:
      data.geminiConfig && typeof data.geminiConfig === 'object'
        ? data.geminiConfig
        : {
            model: 'gemini-3.1-flash-lite-image',
            aspectRatio: '16:9',
            imageSize: '1K',
          },
    positivePrompt: typeof data.positivePrompt === 'string' ? data.positivePrompt : '',
    directionGuidePrompt:
      typeof data.directionGuidePrompt === 'string' ? data.directionGuidePrompt : undefined,
    negativePrompt: typeof data.negativePrompt === 'string' ? data.negativePrompt : '',
    blendConfig: sanitizeTileBlendConfig(data.blendConfig),
    styleAnchorConfig: sanitizeStyleAnchorConfig(data.styleAnchorConfig),
    activeStylePresetId:
      typeof data.activeStylePresetId === 'string' ? data.activeStylePresetId : undefined,
    customStylePresets: Array.isArray(data.customStylePresets) ? data.customStylePresets : [],
  };

  return { snapshot, migratedFrom, warnings };
}
