import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  ImagePlus,
  ListPlus,
  Loader2,
  Palette,
  Play,
  RefreshCw,
  RotateCcw,
  Route,
  Sliders,
  Sparkles,
  Square as StopIcon,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  AlignmentStep,
  ComfyConnectionStatus,
  ComfyUIConfig,
  ContinuityGuideLine,
  DimensionControlMode,
  EngineMode,
  ExpansionSlot,
  GeminiConfig,
  GeminiImageModel,
  GUIDE_KIND_META,
  GuideKind,
  MapTile,
  OverlapCompositeResult,
  StyleAnchorConfig,
  StylePreset,
  StyleReferenceSource,
  TileBlendConfig,
  VRAM_PROFILES,
  VramProfileId,
} from '../types/map';
import {
  analyzeComfyWorkflow,
  DEFAULT_COMFYUI_CONFIG,
  DEFAULT_NEGATIVE_PROMPT,
  DEFAULT_POSITIVE_PROMPT,
} from '../services/generationEngine';
import {
  canUseLocalComfyProxy,
  DEFAULT_COMFYUI_BASE_URL,
  getCurrentPageOrigin,
  isRunningOnLocalhost,
  normalizeComfyBaseUrl,
  saveStoredComfyBaseUrl,
  validateComfyBaseUrl,
} from '../config/comfyui';
import {
  BUILTIN_STYLE_PRESETS,
  findStylePresetById,
  validateImportedStylePreset,
} from '../config/stylePresets';
import {
  assembleLayeredPrompts,
  DEFAULT_DIRECTION_GUIDE_PROMPT,
} from '../utils/promptBuilder';
import { resolveInferenceSizeConfig } from '../utils/projectMigration';
import { anchorSideToChinese } from '../utils/tileGeometry';

interface RightInspectorPanelProps {
  activeTab: 'engine' | 'tile' | 'queue';
  onChangeTab: (tab: 'engine' | 'tile' | 'queue') => void;
  engineMode: EngineMode;
  onChangeEngineMode: (mode: EngineMode) => void;
  positivePrompt: string;
  directionGuidePrompt: string;
  negativePrompt: string;
  onChangePositivePrompt: (val: string) => void;
  onChangeDirectionGuidePrompt: (val: string) => void;
  onChangeNegativePrompt: (val: string) => void;
  comfyConfig: ComfyUIConfig;
  onChangeComfyConfig: (next: ComfyUIConfig) => void;
  comfyConnectionStatus: ComfyConnectionStatus;
  onTestComfyConnection: (overrideUrl?: string) => Promise<ComfyConnectionStatus>;
  geminiConfig: GeminiConfig;
  onChangeGeminiConfig: (next: GeminiConfig) => void;
  // Blend & Color Harmonization
  blendConfig: TileBlendConfig;
  onChangeBlendConfig: (next: TileBlendConfig) => void;
  onReapplyColorHarmonize: (tileKey: string) => void;
  isReharmonizingTile: boolean;
  // Style Presets & Style Anchor
  activeStylePresetId: string;
  customStylePresets: StylePreset[];
  onApplyStylePreset: (preset: StylePreset) => void;
  onSaveCustomStylePreset: (name: string) => void;
  onDeleteCustomStylePreset: (id: string) => void;
  onImportStylePreset: (preset: StylePreset) => void;
  styleAnchorConfig: StyleAnchorConfig;
  onChangeStyleAnchorConfig: (next: StyleAnchorConfig) => void;
  // Concurrency & Queue
  maxConcurrency: number;
  onChangeMaxConcurrency: (n: number) => void;
  queuedSlotKeys: string[];
  activeRunningKeys: string[];
  expansionSlots: ExpansionSlot[];
  onToggleQueueSlot: (key: string) => void;
  onEnqueueAllFrontierSlots: () => void;
  onStartQueue: () => void;
  onStopAllGeneration: () => void;
  onClearQueue: () => void;
  isQueueRunning: boolean;
  // Tile inspector props
  selectedCoordKey: string | null;
  onSelectCoord: (key: string) => void;
  selectedTile: MapTile | null;
  selectedSlot: ExpansionSlot | null;
  slotCustomPrompt: string;
  onChangeSlotCustomPrompt: (key: string, val: string) => void;
  keepAppendAcrossSlots: boolean;
  onChangeKeepAppendAcrossSlots: (keep: boolean) => void;
  // 2:1 Edge Continuity Guide
  isDrawingGuide: boolean;
  onToggleDrawingGuide: () => void;
  activeGuideKind: GuideKind;
  onChangeGuideKind: (kind: GuideKind) => void;
  selectedSlotGuides: ContinuityGuideLine[];
  onClearSelectedSlotGuides: () => void;
  // Composite & Actions
  compositePreview: OverlapCompositeResult | null;
  isComputingComposite: boolean;
  onGenerateSelectedSlot: (col: number, row: number) => void;
  onCancelTileGeneration: (key: string) => void;
  onSelectTileCandidate: (key: string, candidateId: string) => void;
  onManualImportTile: (col: number, row: number, file: File) => void;
  onPullLatestComfyOutput: (col: number, row: number) => void;
  isPullingComfyOutput: boolean;
  onDeleteTile: (key: string) => void;
}

export const RightInspectorPanel: React.FC<RightInspectorPanelProps> = ({
  activeTab,
  onChangeTab,
  engineMode,
  onChangeEngineMode,
  positivePrompt,
  directionGuidePrompt,
  negativePrompt,
  onChangePositivePrompt,
  onChangeDirectionGuidePrompt,
  onChangeNegativePrompt,
  comfyConfig,
  onChangeComfyConfig,
  comfyConnectionStatus,
  onTestComfyConnection,
  geminiConfig,
  onChangeGeminiConfig,
  blendConfig,
  onChangeBlendConfig,
  onReapplyColorHarmonize,
  isReharmonizingTile,
  activeStylePresetId,
  customStylePresets,
  onApplyStylePreset,
  onSaveCustomStylePreset,
  onDeleteCustomStylePreset,
  onImportStylePreset,
  styleAnchorConfig,
  onChangeStyleAnchorConfig,
  maxConcurrency,
  onChangeMaxConcurrency,
  queuedSlotKeys,
  activeRunningKeys,
  expansionSlots,
  onToggleQueueSlot,
  onEnqueueAllFrontierSlots,
  onStartQueue,
  onStopAllGeneration,
  onClearQueue,
  isQueueRunning,
  selectedCoordKey,
  onSelectCoord,
  selectedTile,
  selectedSlot,
  slotCustomPrompt,
  onChangeSlotCustomPrompt,
  keepAppendAcrossSlots,
  onChangeKeepAppendAcrossSlots,
  isDrawingGuide,
  onToggleDrawingGuide,
  activeGuideKind,
  onChangeGuideKind,
  selectedSlotGuides,
  onClearSelectedSlotGuides,
  compositePreview,
  isComputingComposite,
  onGenerateSelectedSlot,
  onCancelTileGeneration,
  onSelectTileCandidate,
  onManualImportTile,
  onPullLatestComfyOutput,
  isPullingComfyOutput,
  onDeleteTile,
}) => {
  const workflowInputRef = useRef<HTMLInputElement | null>(null);
  const manualTileInputRef = useRef<HTMLInputElement | null>(null);
  const stylePresetInputRef = useRef<HTMLInputElement | null>(null);
  const customAnchorInputRef = useRef<HTMLInputElement | null>(null);

  const [showWorkflowEditor, setShowWorkflowEditor] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [showSavePresetInput, setShowSavePresetInput] = useState(false);
  const [presetMessage, setPresetMessage] = useState<string | null>(null);
  const [savedUrlHint, setSavedUrlHint] = useState(false);
  const [nodeDetectMessage, setNodeDetectMessage] = useState<string | null>(null);

  const comfyUrlValidation = validateComfyBaseUrl(comfyConfig.baseUrl);
  const testingConn = comfyConnectionStatus.state === 'testing';
  const runningLocally = isRunningOnLocalhost();
  const usingForcedLocalDirect = canUseLocalComfyProxy(comfyConfig.baseUrl);

  const workflowAnalysis = useMemo(
    () => analyzeComfyWorkflow(comfyConfig.workflowJson, comfyConfig),
    [comfyConfig]
  );
  const capabilityReport = workflowAnalysis.report;
  const isWorkflowJsonValid = capabilityReport.valid;
  const workflowHasPadNode =
    engineMode === 'comfyui' && isWorkflowJsonValid && capabilityReport.hasPadOutpaintNode;

  const inferenceSize = useMemo(() => resolveInferenceSizeConfig(comfyConfig), [comfyConfig]);

  const allStylePresets = useMemo(
    () => [...BUILTIN_STYLE_PRESETS, ...customStylePresets],
    [customStylePresets]
  );
  const activeStylePreset = useMemo(
    () => findStylePresetById(activeStylePresetId, customStylePresets),
    [activeStylePresetId, customStylePresets]
  );

  const updateInferenceSize = (patch: Partial<typeof inferenceSize>) => {
    const nextSize = { ...inferenceSize, ...patch };
    onChangeComfyConfig({
      ...comfyConfig,
      inferenceSize: nextSize,
      sliceTo1024: nextSize.maxEdgePx <= 1024,
    });
  };

  const handleSaveComfyBaseUrl = () => {
    const normalized = normalizeComfyBaseUrl(comfyConfig.baseUrl);
    saveStoredComfyBaseUrl(normalized);
    onChangeComfyConfig({ ...comfyConfig, baseUrl: normalized });
    setSavedUrlHint(true);
    window.setTimeout(() => setSavedUrlHint(false), 1600);
  };

  const handleResetComfyBaseUrl = () => {
    saveStoredComfyBaseUrl(DEFAULT_COMFYUI_BASE_URL);
    onChangeComfyConfig({ ...comfyConfig, baseUrl: DEFAULT_COMFYUI_BASE_URL });
  };

  const handleTestComfy = async () => {
    const normalized = normalizeComfyBaseUrl(comfyConfig.baseUrl);
    if (normalized && normalized !== comfyConfig.baseUrl) {
      saveStoredComfyBaseUrl(normalized);
      onChangeComfyConfig({ ...comfyConfig, baseUrl: normalized });
    }
    await onTestComfyConnection(normalized || comfyConfig.baseUrl);
  };

  const applyAutoDetectedNodes = (workflowJson: string, baseConfig: ComfyUIConfig) => {
    const { detected, report } = analyzeComfyWorkflow(workflowJson);
    if (!detected || detected.matchedCount === 0) {
      setNodeDetectMessage('未自动匹配到标准节点，请手动核对下方节点 ID。');
      return { ...baseConfig, workflowJson };
    }
    const modeNote =
      report.architectureHint === 'pad_outpaint'
        ? '（扩边直传模式：主图真实边缘直传 + 精准裁切回填）'
        : report.architectureHint === 'flux_reference'
          ? '（FLUX / ReferenceLatent 架构：支持宽高同步与无负向降级）'
          : '（遮罩重绘模式：原图边缘锁定 + 主图色调柔化延展）';
    setNodeDetectMessage(`已自动识别 ${detected.matchedCount} 个节点 ID${modeNote}`);
    return {
      ...baseConfig,
      workflowJson,
      imageNodeId: detected.imageNodeId ?? baseConfig.imageNodeId,
      maskNodeId:
        detected.maskNodeId ??
        (report.hasPadOutpaintNode || report.hasReferenceLatentNode ? '' : baseConfig.maskNodeId),
      styleImageNodeId: detected.styleImageNodeId ?? '',
      positivePromptNodeId: detected.positivePromptNodeId ?? baseConfig.positivePromptNodeId,
      negativePromptNodeId:
        report.negativePromptSupport === 'native_text'
          ? detected.negativePromptNodeId ?? baseConfig.negativePromptNodeId
          : '',
      outputNodeId: detected.outputNodeId ?? baseConfig.outputNodeId,
      seedNodeId: detected.seedNodeId ?? baseConfig.seedNodeId,
    };
  };

  const handleUploadWorkflow = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const nextConfig = applyAutoDetectedNodes(reader.result, comfyConfig);
        onChangeComfyConfig(nextConfig);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleAutoDetectNodesClick = () => {
    const nextConfig = applyAutoDetectedNodes(comfyConfig.workflowJson, comfyConfig);
    onChangeComfyConfig(nextConfig);
  };

  const handleDownloadWorkflowTemplate = () => {
    const blob = new Blob([comfyConfig.workflowJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'comfyui_isometric_outpaint_api.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadDataUrl = (dataUrl: string, filename: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
  };

  const targetCoord = selectedSlot
    ? { col: selectedSlot.col, row: selectedSlot.row }
    : selectedTile
      ? { col: selectedTile.col, row: selectedTile.row }
      : null;

  // Sort queued slots by known neighbor count descending (先补夹角、再扩单边)
  const prioritizedQueueSlots = queuedSlotKeys
    .map((key) => {
      const slot = expansionSlots.find((s) => s.key === key);
      if (slot) return slot;
      const [c, r] = key.split(',').map(Number);
      return {
        key,
        col: c,
        row: r,
        neighbors: [],
        cardinalNeighborCount: 0,
        primaryDirection: 'right' as const,
        outpaintDirections: ['right' as const],
        expansionLabel: '待扩图',
      };
    })
    .sort(
      (a, b) =>
        b.cardinalNeighborCount - a.cardinalNeighborCount ||
        b.neighbors.length - a.neighbors.length
    );

  const assembledPromptPreview = assembleLayeredPrompts({
    globalPositive: positivePrompt,
    directionGuide: directionGuidePrompt,
    slotCustomPrompt,
    globalNegative: negativePrompt,
    outpaintDirections:
      compositePreview?.outpaintDirections ?? selectedSlot?.outpaintDirections ?? [],
    guides: selectedSlotGuides,
    guideSemantics: activeStylePreset?.guideSemantics,
  });

  const handleExportCurrentStylePreset = () => {
    const payload: StylePreset = {
      id: activeStylePreset?.id || `custom_${Date.now().toString(36)}`,
      name: activeStylePreset?.name || '自定义地图风格预设',
      perspectiveTag: activeStylePreset?.perspectiveTag || 'custom',
      globalPositive: positivePrompt,
      directionGuide: directionGuidePrompt,
      globalNegative: negativePrompt,
      guideSemantics: activeStylePreset?.guideSemantics,
      recommendedBlend: blendConfig,
      recommendedAlignment: inferenceSize.alignmentStep,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${payload.id}.style.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportStylePresetFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const validPreset = validateImportedStylePreset(parsed);
        onImportStylePreset(validPreset);
        setPresetMessage(`已导入并应用预设「${validPreset.name}」`);
      } catch (err) {
        setPresetMessage(err instanceof Error ? err.message : '导入预设失败');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleUploadCustomAnchor = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChangeStyleAnchorConfig({
          ...styleAnchorConfig,
          source: 'custom_anchor',
          customAnchorDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCopyDiagnostics = async () => {
    const diagPayload = {
      coord: targetCoord,
      status: selectedTile?.status,
      errorMessage: selectedTile?.errorMessage,
      diagnostics: selectedTile?.lastDiagnostics,
      workflowReport: {
        architectureHint: capabilityReport.architectureHint,
        negativePromptSupport: capabilityReport.negativePromptSupport,
        warnings: capabilityReport.warnings,
      },
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagPayload, null, 2));
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 1600);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <aside className="w-[348px] shrink-0 bg-[#0F1522] border-l border-slate-800/90 flex flex-col h-full overflow-hidden">
      {/* Top 3-Tab Segmented Switcher */}
      <div className="p-2.5 border-b border-slate-800/80 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800/80">
          <button
            type="button"
            onClick={() => onChangeTab('engine')}
            className={`h-8 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'engine'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            生图引擎
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('tile')}
            className={`h-8 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'tile'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            区块检查
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('queue')}
            className={`h-8 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'queue'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            批量队列 {queuedSlotKeys.length > 0 ? `(${queuedSlotKeys.length})` : ''}
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {activeTab === 'engine' ? (
          <>
            {/* Dual Engine Switcher */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300 block">生图模式</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChangeEngineMode('comfyui')}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    engineMode === 'comfyui'
                      ? 'bg-teal-500/10 border-teal-500/60 text-slate-100'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Cpu className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    <span className="truncate">本地 ComfyUI</span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">8GB 显存 · 0 费用</div>
                </button>

                <button
                  type="button"
                  onClick={() => onChangeEngineMode('gemini')}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    engineMode === 'gemini'
                      ? 'bg-teal-500/10 border-teal-500/60 text-slate-100'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">Nano Banana</span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">Gemini 在线扩图</div>
                </button>
              </div>
            </div>

            {/* VRAM Budget, Alignment Step & Concurrency Controls */}
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">队列最大并发数</span>
                <div className="flex items-center gap-1">
                  {[1, 2].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onChangeMaxConcurrency(n)}
                      className={`h-6 px-2.5 rounded text-xs font-mono-tabular transition-colors cursor-pointer ${
                        maxConcurrency === n
                          ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-500/40'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {n} 并发
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">显存 / 推理边长预设</span>
                  <span className="font-mono-tabular text-[11px] text-teal-300">
                    ≤ {inferenceSize.maxEdgePx}px
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(Object.keys(VRAM_PROFILES) as Array<Exclude<VramProfileId, 'custom'>>).map(
                    (pid) => {
                      const prof = VRAM_PROFILES[pid];
                      const active = inferenceSize.vramProfile === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() =>
                            updateInferenceSize({
                              vramProfile: pid,
                              maxEdgePx: prof.maxEdgePx,
                            })
                          }
                          title={prof.desc}
                          className={`h-7 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer truncate ${
                            active
                              ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                              : 'bg-slate-800/90 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {prof.label}
                        </button>
                      );
                    }
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400 block">自定义最大边 (px)</span>
                    <input
                      type="number"
                      min={256}
                      max={4096}
                      step={64}
                      value={inferenceSize.maxEdgePx}
                      onChange={(e) => {
                        const v = Math.max(256, Math.min(4096, Number(e.target.value) || 1024));
                        updateInferenceSize({ vramProfile: 'custom', maxEdgePx: v });
                      }}
                      className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400 block">
                      对齐步长 (SDXL=8 / FLUX=16)
                    </span>
                    <select
                      value={inferenceSize.alignmentStep}
                      onChange={(e) =>
                        updateInferenceSize({
                          alignmentStep: Number(e.target.value) as AlignmentStep,
                        })
                      }
                      className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                    >
                      <option value={8}>8 px</option>
                      <option value={16}>16 px</option>
                      <option value={32}>32 px</option>
                      <option value={64}>64 px</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {/* Mode Specific Settings */}
            {engineMode === 'comfyui' ? (
              <div className="space-y-4 pt-1 border-t border-slate-800/80">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="comfy-url" className="text-xs font-medium text-slate-300">
                      ComfyUI 基础地址 (comfyBaseUrl)
                    </label>
                    <span
                      className={`text-[11px] font-medium ${
                        comfyConnectionStatus.state === 'connected'
                          ? 'text-emerald-400'
                          : comfyConnectionStatus.state === 'error'
                            ? 'text-red-400'
                            : comfyConnectionStatus.state === 'testing'
                              ? 'text-teal-400'
                              : 'text-slate-500'
                      }`}
                    >
                      {comfyConnectionStatus.state === 'connected'
                        ? '已连接'
                        : comfyConnectionStatus.state === 'error'
                          ? '连接异常'
                          : comfyConnectionStatus.state === 'testing'
                            ? '检测中...'
                            : '未检测'}
                    </span>
                  </div>

                  <input
                    id="comfy-url"
                    type="text"
                    value={comfyConfig.baseUrl}
                    onChange={(e) =>
                      onChangeComfyConfig({ ...comfyConfig, baseUrl: e.target.value })
                    }
                    onBlur={() => {
                      const normalized = normalizeComfyBaseUrl(comfyConfig.baseUrl);
                      if (normalized && normalized !== comfyConfig.baseUrl) {
                        onChangeComfyConfig({ ...comfyConfig, baseUrl: normalized });
                      }
                    }}
                    placeholder={DEFAULT_COMFYUI_BASE_URL}
                    className={`w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border focus:outline-none text-xs font-mono-tabular text-slate-200 ${
                      comfyUrlValidation.valid
                        ? 'border-slate-800 focus:border-teal-500/70'
                        : 'border-red-500/60 focus:border-red-400'
                    }`}
                  />

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={handleSaveComfyBaseUrl}
                      disabled={!comfyUrlValidation.valid}
                      className="h-7 px-2 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {savedUrlHint ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span className="text-emerald-300">已保存</span>
                        </>
                      ) : (
                        <span>保存地址</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleTestComfy}
                      disabled={testingConn || !comfyUrlValidation.valid}
                      className="h-7 px-2 rounded-md bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/40 disabled:opacity-45 text-teal-300 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {testingConn ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>测试连接</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleResetComfyBaseUrl}
                      className="h-7 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复默认</span>
                    </button>
                  </div>

                  {comfyUrlValidation.valid ? (
                    <div className="space-y-0.5 text-[11px] text-slate-500">
                      <div className="font-mono-tabular truncate">
                        请求基准：{comfyUrlValidation.normalized}
                      </div>
                      {usingForcedLocalDirect && (
                        <div className="text-emerald-400/90">
                          通道：本地强制直连（无跨域限制 · 自动绕开系统代理）
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-2 rounded-md border bg-red-500/10 border-red-500/30 text-[11px] text-red-300 leading-relaxed flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{comfyUrlValidation.error}</span>
                    </div>
                  )}

                  {!runningLocally && (
                    <div className="p-2 rounded-md border bg-amber-500/5 border-amber-500/25 text-[11px] text-amber-200/90 leading-relaxed">
                      当前浏览器打开的是云端预览地址（{getCurrentPageOrigin()}），无法访问你电脑的 127.0.0.1。请下载代码并在本机启动后，在浏览器打开 http://localhost:3000 即可自动强制本地直连。
                    </div>
                  )}

                  {runningLocally && comfyUrlValidation.warning && (
                    <div className="p-2 rounded-md border bg-amber-500/5 border-amber-500/25 text-[11px] text-amber-200/90 leading-relaxed">
                      {comfyUrlValidation.warning}
                    </div>
                  )}

                  {comfyConnectionStatus.state !== 'idle' && comfyConnectionStatus.message && (
                    <div
                      className={`p-2 rounded-md border text-[11px] leading-relaxed flex items-start gap-1.5 ${
                        comfyConnectionStatus.state === 'connected'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : comfyConnectionStatus.state === 'testing'
                            ? 'bg-slate-800/70 border-slate-700 text-slate-300'
                            : 'bg-red-500/10 border-red-500/30 text-red-300'
                      }`}
                    >
                      {comfyConnectionStatus.state === 'connected' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : comfyConnectionStatus.state === 'testing' ? (
                        <Loader2 className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin text-teal-400" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{comfyConnectionStatus.message}</span>
                    </div>
                  )}
                </div>

                {/* Workflow JSON */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300">API 格式工作流 JSON</span>
                    <span
                      className={`text-[11px] font-mono-tabular ${
                        isWorkflowJsonValid ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {isWorkflowJsonValid ? 'JSON 有效' : '格式错误'}
                    </span>
                  </div>

                  <input
                    ref={workflowInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleUploadWorkflow}
                    className="hidden"
                  />

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => workflowInputRef.current?.click()}
                      className="h-8 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>上传 JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowWorkflowEditor((v) => !v)}
                      className="h-8 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Code2 className="w-3 h-3" />
                      <span>{showWorkflowEditor ? '收起' : '编辑 JSON'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadWorkflowTemplate}
                      className="h-8 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>下载模板</span>
                    </button>
                  </div>

                  {showWorkflowEditor && (
                    <div className="space-y-1.5">
                      <textarea
                        value={comfyConfig.workflowJson}
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, workflowJson: e.target.value })
                        }
                        rows={8}
                        spellCheck={false}
                        className="w-full p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-[11px] font-mono-tabular text-slate-300 leading-relaxed"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setNodeDetectMessage(null);
                          onChangeComfyConfig({
                            ...DEFAULT_COMFYUI_CONFIG,
                            baseUrl: comfyConfig.baseUrl,
                            sliceTo1024: comfyConfig.sliceTo1024,
                            invertMask: comfyConfig.invertMask,
                          });
                        }}
                        className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复默认 SDXL Inpaint 模板</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Workflow Capability Summary & Node IDs */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-300">节点映射与能力探测</span>
                    <button
                      type="button"
                      onClick={handleAutoDetectNodesClick}
                      disabled={!isWorkflowJsonValid}
                      className="text-[11px] text-teal-400 hover:text-teal-300 disabled:text-slate-600 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      自动识别节点
                    </button>
                  </div>

                  {isWorkflowJsonValid && (
                    <div className="p-2.5 rounded-md bg-[#0B0F17] border border-slate-800/90 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">识别架构</span>
                        <span className="font-mono-tabular text-teal-300">
                          {capabilityReport.architectureHint === 'pad_outpaint'
                            ? '扩边直传 (Outpaint Pad)'
                            : capabilityReport.architectureHint === 'flux_reference'
                              ? 'FLUX / ReferenceLatent'
                              : capabilityReport.architectureHint === 'sdxl_inpaint'
                                ? '遮罩重绘 (Inpaint)'
                                : '通用单图工作流'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] font-mono-tabular text-slate-400">
                        <span className={capabilityReport.matchedFields.image.nodeId ? 'text-emerald-400' : 'text-red-400'}>
                          图:{capabilityReport.matchedFields.image.nodeId || '缺'}
                        </span>
                        <span className={capabilityReport.hasPadOutpaintNode ? 'text-emerald-400' : capabilityReport.hasMaskNode ? 'text-emerald-400' : 'text-slate-500'}>
                          {capabilityReport.hasPadOutpaintNode
                            ? `扩边:#${capabilityReport.padNodeIds.join(',')}`
                            : capabilityReport.hasMaskNode
                              ? `遮罩:${capabilityReport.matchedFields.mask.nodeId}`
                              : '无遮罩/扩边'}
                        </span>
                        <span className={capabilityReport.negativePromptSupport === 'native_text' ? 'text-emerald-400' : 'text-amber-400'}>
                          负向:{capabilityReport.negativePromptSupport === 'native_text' ? capabilityReport.matchedFields.negativePrompt.nodeId : '无独立节点'}
                        </span>
                        <span className={capabilityReport.dimensionTargets.length > 0 ? 'text-sky-400' : 'text-slate-500'}>
                          尺寸节点:{capabilityReport.dimensionTargets.length}
                        </span>
                      </div>
                      {capabilityReport.warnings.length > 0 && (
                        <div className="pt-1.5 border-t border-slate-800/80 space-y-1">
                          {capabilityReport.warnings.map((w, i) => (
                            <div key={i} className="text-[10px] text-amber-300/90 leading-relaxed flex items-start gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-400" />
                              <span>{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {nodeDetectMessage && (
                    <div className="text-[11px] text-teal-300/90 leading-relaxed">
                      {nodeDetectMessage}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">图像输入 (LoadImage)</span>
                      <input
                        type="text"
                        value={comfyConfig.imageNodeId}
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, imageNodeId: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">遮罩输入 (可选)</span>
                      <input
                        type="text"
                        value={comfyConfig.maskNodeId}
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, maskNodeId: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">正向提示词节点</span>
                      <input
                        type="text"
                        value={comfyConfig.positivePromptNodeId}
                        onChange={(e) =>
                          onChangeComfyConfig({
                            ...comfyConfig,
                            positivePromptNodeId: e.target.value,
                          })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">
                        负向提示词节点
                        {capabilityReport.negativePromptSupport !== 'native_text' ? ' (降级)' : ''}
                      </span>
                      <input
                        type="text"
                        value={comfyConfig.negativePromptNodeId}
                        placeholder={
                          capabilityReport.negativePromptSupport === 'native_text'
                            ? '节点 ID'
                            : '当前工作流无独立负向节点'
                        }
                        onChange={(e) =>
                          onChangeComfyConfig({
                            ...comfyConfig,
                            negativePromptNodeId: e.target.value,
                          })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">输出图像 (SaveImage)</span>
                      <input
                        type="text"
                        value={comfyConfig.outputNodeId}
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, outputNodeId: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">随机种子 (Sampler)</span>
                      <input
                        type="text"
                        value={comfyConfig.seedNodeId}
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, seedNodeId: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1 col-span-2">
                      <span className="text-[11px] text-slate-400 block">
                        风格参考图节点 (可选 · IP-Adapter / Redux / ReferenceLatent)
                      </span>
                      <input
                        type="text"
                        value={comfyConfig.styleImageNodeId || ''}
                        placeholder="留空则跳过，若工作流有风格 LoadImage 可填其 ID"
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, styleImageNodeId: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">宽高/调度器同步</span>
                      <select
                        value={comfyConfig.dimensionControlMode || 'auto'}
                        onChange={(e) =>
                          onChangeComfyConfig({
                            ...comfyConfig,
                            dimensionControlMode: e.target.value as DimensionControlMode,
                          })
                        }
                        className="w-full h-8 px-2 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-[11px] text-slate-200"
                      >
                        <option value="auto">自动（保留连线）</option>
                        <option value="workflow_managed">交由工作流内部</option>
                        <option value="force_inject">强制写入目标宽高</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">宽高节点 ID (可选)</span>
                      <input
                        type="text"
                        value={comfyConfig.dimensionNodeIds || ''}
                        placeholder="留空自动识别 FLUX/Latent"
                        onChange={(e) =>
                          onChangeComfyConfig({ ...comfyConfig, dimensionNodeIds: e.target.value })
                        }
                        className="w-full h-8 px-2 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                      />
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 pt-1 border-t border-slate-800/80">
                <div className="space-y-1.5">
                  <label htmlFor="gemini-model" className="text-xs font-medium text-slate-300 block">
                    Gemini 图像模型
                  </label>
                  <select
                    id="gemini-model"
                    value={geminiConfig.model}
                    onChange={(e) =>
                      onChangeGeminiConfig({
                        ...geminiConfig,
                        model: e.target.value as GeminiImageModel,
                      })
                    }
                    className="w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-200"
                  >
                    <option value="gemini-3.1-flash-lite-image">
                      gemini-3.1-flash-lite-image (Nano Banana 快速扩图)
                    </option>
                    <option value="gemini-nano-banana-3">
                      gemini-nano-banana-3 (Nano Banana 3 高清精修)
                    </option>
                    <option value="gemini-3-pro-image">
                      gemini-3-pro-image (Nano Banana Pro 复杂场景)
                    </option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400 block">输出宽高比</span>
                    <select
                      value={geminiConfig.aspectRatio}
                      onChange={(e) =>
                        onChangeGeminiConfig({ ...geminiConfig, aspectRatio: e.target.value })
                      }
                      className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200"
                    >
                      <option value="16:9">16:9</option>
                      <option value="4:3">4:3</option>
                      <option value="3:2">3:2</option>
                      <option value="1:1">1:1</option>
                      <option value="3:4">3:4</option>
                      <option value="9:16">9:16</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400 block">分辨率</span>
                    <select
                      value={geminiConfig.imageSize}
                      disabled={geminiConfig.model === 'gemini-3.1-flash-lite-image'}
                      onChange={(e) =>
                        onChangeGeminiConfig({
                          ...geminiConfig,
                          imageSize: e.target.value as '1K' | '2K' | '4K',
                        })
                      }
                      className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-mono-tabular text-slate-200 disabled:opacity-45"
                    >
                      <option value="1K">1K</option>
                      <option value="2K">2K</option>
                      <option value="4K">4K</option>
                    </select>
                  </label>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                  Nano Banana 模式经由服务端 <code className="font-mono-tabular text-slate-300">/api/generate-tile</code> 调用，自动使用 AI Studio Settings &gt; Secrets 中配置的计费 Key。
                </div>
              </div>
            )}

            {/* Overlap Blending & Color Harmonization */}
            <div className="space-y-2.5 pt-4 border-t border-slate-800/80">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-teal-400" />
                  <span>拼接融合与色彩校正</span>
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blendConfig.colorMatchEnabled}
                    onChange={(e) =>
                      onChangeBlendConfig({ ...blendConfig, colorMatchEnabled: e.target.checked })
                    }
                    className="accent-teal-500 w-3.5 h-3.5 cursor-pointer"
                  />
                  <span>色彩校正</span>
                </label>
              </div>

              <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-2.5 text-[11px]">
                {blendConfig.colorMatchEnabled && (
                  <>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-slate-400">
                        <span>明度/对比度对齐强度</span>
                        <span className="font-mono-tabular text-teal-300">
                          {Math.round(blendConfig.luminanceStrength * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(blendConfig.luminanceStrength * 100)}
                        onChange={(e) =>
                          onChangeBlendConfig({
                            ...blendConfig,
                            luminanceStrength: Number(e.target.value) / 100,
                          })
                        }
                        className="w-full accent-teal-500 cursor-pointer"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-slate-400">
                        <span>色温/色偏对齐强度</span>
                        <span className="font-mono-tabular text-teal-300">
                          {Math.round(blendConfig.chromaStrength * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(blendConfig.chromaStrength * 100)}
                        onChange={(e) =>
                          onChangeBlendConfig({
                            ...blendConfig,
                            chromaStrength: Number(e.target.value) / 100,
                          })
                        }
                        className="w-full accent-teal-500 cursor-pointer"
                      />
                    </div>
                  </>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-800/70">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400 block">羽化曲线</span>
                    <select
                      value={blendConfig.featherEnabled ? blendConfig.featherCurve : 'off'}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === 'off') {
                          onChangeBlendConfig({ ...blendConfig, featherEnabled: false });
                        } else {
                          onChangeBlendConfig({
                            ...blendConfig,
                            featherEnabled: true,
                            featherCurve: v as 'linear' | 'smoothstep',
                          });
                        }
                      }}
                      className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-200"
                    >
                      <option value="smoothstep">Smoothstep 柔化</option>
                      <option value="linear">线性渐变</option>
                      <option value="off">关闭羽化</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400 block">
                      原图重叠保护 ({Math.round(blendConfig.overlapProtectRatio * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={50}
                      value={Math.round(blendConfig.overlapProtectRatio * 100)}
                      onChange={(e) =>
                        onChangeBlendConfig({
                          ...blendConfig,
                          overlapProtectRatio: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-teal-500 cursor-pointer mt-1.5"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Style Presets & Style Anchor Strategy */}
            <div className="space-y-3 pt-4 border-t border-slate-800/80">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-amber-400" />
                  <span>风格预设与锚点策略</span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stylePresetInputRef.current?.click()}
                    className="text-[11px] text-slate-400 hover:text-teal-300 cursor-pointer"
                  >
                    导入
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCurrentStylePreset}
                    className="text-[11px] text-slate-400 hover:text-teal-300 cursor-pointer"
                  >
                    导出
                  </button>
                </div>
              </div>

              <input
                ref={stylePresetInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportStylePresetFile}
                className="hidden"
              />
              <input
                ref={customAnchorInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadCustomAnchor}
                className="hidden"
              />

              <div className="space-y-2 p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800/90">
                <div className="flex items-center gap-1.5">
                  <select
                    value={activeStylePresetId}
                    onChange={(e) => {
                      const found = findStylePresetById(e.target.value, customStylePresets);
                      if (found) {
                        onApplyStylePreset(found);
                        setPresetMessage(`已切换预设「${found.name}」`);
                      }
                    }}
                    className="flex-1 h-8 px-2 rounded bg-[#0F1522] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-200"
                  >
                    {allStylePresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowSavePresetInput((v) => !v)}
                    className="h-8 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    另存
                  </button>
                  {activeStylePreset && !activeStylePreset.builtIn && (
                    <button
                      type="button"
                      onClick={() => onDeleteCustomStylePreset(activeStylePreset.id)}
                      title="删除此自定义预设"
                      className="h-8 px-2 rounded bg-slate-800 hover:bg-red-500/20 text-slate-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {showSavePresetInput && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      placeholder="输入新预设名称..."
                      className="flex-1 h-7 px-2 rounded bg-[#0F1522] border border-slate-700 text-xs text-slate-200"
                    />
                    <button
                      type="button"
                      disabled={!newPresetName.trim()}
                      onClick={() => {
                        onSaveCustomStylePreset(newPresetName.trim());
                        setNewPresetName('');
                        setShowSavePresetInput(false);
                        setPresetMessage('已保存自定义风格预设');
                      }}
                      className="h-7 px-2.5 rounded bg-teal-500 text-slate-950 text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      保存
                    </button>
                  </div>
                )}

                {presetMessage && (
                  <div className="text-[10px] text-teal-300/90">{presetMessage}</div>
                )}

                <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                  <label className="space-y-1 block">
                    <span className="text-[10px] text-slate-400 block">
                      风格参考图来源（传给 styleImageNodeId）
                    </span>
                    <select
                      value={styleAnchorConfig.source}
                      onChange={(e) =>
                        onChangeStyleAnchorConfig({
                          ...styleAnchorConfig,
                          source: e.target.value as StyleReferenceSource,
                        })
                      }
                      className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-200"
                    >
                      <option value="center_tile">中心主图 (0,0) · 防多轮画风漂移</option>
                      <option value="nearest_neighbor">紧邻父分块 · 适合跨群落渐变</option>
                      <option value="custom_anchor">自定义风格锚点图</option>
                      <option value="disabled">关闭风格参考图上传</option>
                    </select>
                  </label>

                  {styleAnchorConfig.source === 'custom_anchor' && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-400 truncate">
                        {styleAnchorConfig.customAnchorDataUrl ? '已载入自定义锚点图' : '未上传锚点图'}
                      </span>
                      <button
                        type="button"
                        onClick={() => customAnchorInputRef.current?.click()}
                        className="h-6 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 cursor-pointer"
                      >
                        上传锚点图
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <label className="space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  1. 全局正向提示词 (Global Positive)
                </span>
                <textarea
                  value={positivePrompt}
                  onChange={(e) => onChangePositivePrompt(e.target.value)}
                  rows={3}
                  className="w-full p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-200 leading-relaxed resize-y"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  2. 方向/走向引导词 (Direction &amp; Terrain Guide)
                </span>
                <textarea
                  value={directionGuidePrompt}
                  onChange={(e) => onChangeDirectionGuidePrompt(e.target.value)}
                  rows={2}
                  placeholder="自动与当前扩图方向、引导线及分块定制词合并清洗..."
                  className="w-full p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-200 leading-relaxed resize-y"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  3. 全局负向提示词 (Global Negative)
                </span>
                <textarea
                  value={negativePrompt}
                  onChange={(e) => onChangeNegativePrompt(e.target.value)}
                  rows={2}
                  className="w-full p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-300 leading-relaxed resize-y"
                />
              </label>
            </div>
          </>
        ) : activeTab === 'tile' ? (
          /* TAB 2: TILE & SLOT INSPECTOR + 3 CANDIDATES + 2:1 CONTINUITY GUIDE */
          <div className="space-y-4">
            <input
              ref={manualTileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && targetCoord) {
                  onManualImportTile(targetCoord.col, targetCoord.row, file);
                }
                e.target.value = '';
              }}
              className="hidden"
            />

            {/* Quick 4-Way & Frontier Slot Switcher */}
            {expansionSlots.length > 0 && (
              <div className="space-y-1.5 pb-2.5 border-b border-slate-800/80">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>快速切换待扩方向</span>
                  <span className="font-mono-tabular text-slate-500">
                    {expansionSlots.length} 个可扩槽位
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-28 overflow-y-auto pr-0.5">
                  {expansionSlots.map((slot) => {
                    const isActive = selectedCoordKey === slot.key;
                    const arrow =
                      slot.primaryDirection === 'left'
                        ? '←'
                        : slot.primaryDirection === 'right'
                          ? '→'
                          : slot.primaryDirection === 'up'
                            ? '↑'
                            : '↓';
                    return (
                      <button
                        key={slot.key}
                        type="button"
                        onClick={() => onSelectCoord(slot.key)}
                        className={`h-8 px-2 rounded-md border text-[11px] font-medium flex items-center justify-between gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-teal-500/20 border-teal-400/70 text-teal-200'
                            : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
                        }`}
                      >
                        <span className="truncate">
                          {arrow} {slot.expansionLabel.replace('扩图', '')}
                        </span>
                        <span className="font-mono-tabular text-[10px] text-slate-400 shrink-0">
                          ({slot.col},{slot.row})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {!selectedCoordKey || (!selectedTile && !selectedSlot) ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-xs text-slate-400">未选中画布区块</p>
                <p className="text-[11px] text-slate-500 leading-relaxed px-4">
                  点击画布上的分块或上方方向按钮即可预览裁剪参考图、编辑固定与追加提示词并直接扩图。
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-slate-100 font-mono-tabular">
                      区块 ({targetCoord!.col}, {targetCoord!.row})
                    </h3>
                    <span className="text-[11px] text-teal-300 font-medium">
                      {selectedSlot
                        ? `待扩图 · ${selectedSlot.expansionLabel}`
                        : selectedTile?.col === 0 && selectedTile?.row === 0
                          ? '中心主图'
                          : selectedTile?.status === 'generating'
                            ? '生成中'
                            : selectedTile?.status === 'error'
                              ? '生成失败'
                              : selectedTile?.engine === 'comfyui'
                                ? 'ComfyUI'
                                : selectedTile?.engine === 'gemini'
                                  ? 'Nano Banana'
                                  : '手动导入'}
                    </span>
                  </div>
                  {compositePreview && compositePreview.anchors.length > 0 && (
                    <div className="space-y-0.5 text-[11px] text-slate-400">
                      <div className="text-slate-300 font-medium">
                        {compositePreview.expansionLabel}：{compositePreview.anchorSummary}
                      </div>
                      <div className="font-mono-tabular text-slate-500">
                        重叠像素：
                        {compositePreview.anchors
                          .map((a) => `${anchorSideToChinese(a.side)} (${a.pixelsX}×${a.pixelsY})`)
                          .join(' · ')}
                      </div>
                    </div>
                  )}
                </div>

                {selectedTile?.status === 'error' && selectedTile.errorMessage && (
                  <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-[11px] text-red-200 leading-relaxed space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <span>{selectedTile.errorMessage}</span>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleCopyDiagnostics}
                        className="text-[10px] text-red-200/90 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedDiag ? '已复制排错信息' : '复制排错信息'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Existing Generated Tile + 3-Version Candidate Switcher + Non-Destructive Color Re-Harmonize */}
                {selectedTile?.status === 'generated' && selectedTile.imageDataUrl && (
                  <div className="space-y-2">
                    <div className="rounded-lg overflow-hidden border border-slate-800 bg-[#0B0F17]">
                      <img
                        src={selectedTile.imageDataUrl}
                        alt={`分块 (${selectedTile.col}, ${selectedTile.row})`}
                        referrerPolicy="no-referrer"
                        className="w-full h-auto block"
                      />
                    </div>

                    {!(selectedTile.col === 0 && selectedTile.row === 0) && (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={isReharmonizingTile}
                          onClick={() => onReapplyColorHarmonize(selectedTile.key)}
                          className="h-7 px-2.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[11px] text-teal-300 flex items-center gap-1.5 cursor-pointer"
                        >
                          {isReharmonizingTile ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sliders className="w-3 h-3" />
                          )}
                          <span>
                            {blendConfig.colorMatchEnabled
                              ? '按当前色彩参数重算本块'
                              : '还原未校正原图'}
                          </span>
                        </button>
                        {selectedTile.lastDiagnostics && (
                          <button
                            type="button"
                            onClick={() => setShowDiagnostics((v) => !v)}
                            className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            {showDiagnostics ? '收起诊断' : '执行诊断'}
                          </button>
                        )}
                      </div>
                    )}

                    {showDiagnostics && selectedTile.lastDiagnostics && (
                      <div className="p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 text-[10px] font-mono-tabular text-slate-400 space-y-1">
                        <div className="flex items-center justify-between text-slate-300">
                          <span>{selectedTile.lastDiagnostics.modeLabel}</span>
                          <button
                            type="button"
                            onClick={handleCopyDiagnostics}
                            className="text-teal-400 hover:text-teal-300 cursor-pointer"
                          >
                            {copiedDiag ? '已复制' : '复制'}
                          </button>
                        </div>
                        <div>
                          实传 {selectedTile.lastDiagnostics.uploadWidth}×
                          {selectedTile.lastDiagnostics.uploadHeight} · 对齐步长{' '}
                          {selectedTile.lastDiagnostics.alignmentStep}px
                        </div>
                        {selectedTile.lastDiagnostics.injectedNodes.length > 0 && (
                          <div className="break-all">
                            注入：{selectedTile.lastDiagnostics.injectedNodes.join(' · ')}
                          </div>
                        )}
                        {selectedTile.lastDiagnostics.colorMatchDelta && (
                          <div className="text-teal-300/90">
                            色彩校正：ΔL {selectedTile.lastDiagnostics.colorMatchDelta.lumaShift}{' '}
                            · 增益 {selectedTile.lastDiagnostics.colorMatchDelta.lumaGain} · 采样{' '}
                            {selectedTile.lastDiagnostics.colorMatchDelta.sampledPixels}px
                          </div>
                        )}
                      </div>
                    )}

                    {selectedTile.candidates && selectedTile.candidates.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>候选抽卡版本（保留最近 3 版）</span>
                          <span className="font-mono-tabular">
                            {selectedTile.candidates.length}/3
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {selectedTile.candidates.map((cand, idx) => {
                            const isActive =
                              selectedTile.activeCandidateId === cand.id ||
                              (!selectedTile.activeCandidateId && idx === 0);
                            return (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => onSelectTileCandidate(selectedTile.key, cand.id)}
                                className={`relative rounded overflow-hidden border aspect-video cursor-pointer transition-all ${
                                  isActive
                                    ? 'border-teal-400 ring-1 ring-teal-400/60'
                                    : 'border-slate-800 opacity-70 hover:opacity-100'
                                }`}
                              >
                                <img
                                  src={cand.imageDataUrl}
                                  alt={`候选 ${idx + 1}`}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[10px] font-mono-tabular text-slate-200">
                                  V{idx + 1}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Dual Draggable & Persisted Prompt Boxes: Fixed Prompt + Append Prompt */}
                {!(selectedTile?.col === 0 && selectedTile?.row === 0) && (
                  <div className="space-y-3 pt-2 border-t border-slate-800/80">
                    {/* Box 1: Fixed Prompt (Global & Persisted) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="tile-fixed-prompt"
                          className="text-xs font-medium text-slate-200 flex items-center gap-1.5"
                        >
                          <span>固定提示词</span>
                          <span className="text-[10px] font-normal text-slate-400">
                            · 全局保留
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => onChangePositivePrompt(DEFAULT_POSITIVE_PROMPT)}
                          className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          恢复默认
                        </button>
                      </div>
                      <textarea
                        id="tile-fixed-prompt"
                        value={positivePrompt}
                        onChange={(e) => onChangePositivePrompt(e.target.value)}
                        rows={4}
                        placeholder="输入画风、2:1 轴测视角、光影与材质等固定提示词（自动持久保存，拖动右下角可拉长）..."
                        className="w-full min-h-[84px] p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-100 leading-relaxed resize-y"
                      />
                    </div>

                    {/* Box 2: Append Prompt (Draggable & Persisted with Cross-Slot Keep Toggle) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="tile-append-prompt"
                          className="text-xs font-medium text-slate-200 flex items-center gap-1.5"
                        >
                          <span>追加提示词</span>
                          <span className="text-[10px] font-normal text-slate-400">
                            · 自动保留
                          </span>
                        </label>
                        <div className="flex items-center gap-2.5">
                          <label className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer select-none whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={keepAppendAcrossSlots}
                              onChange={(e) => onChangeKeepAppendAcrossSlots(e.target.checked)}
                              className="accent-teal-500 w-3 h-3 cursor-pointer"
                            />
                            <span>跨区块保留</span>
                          </label>
                          {slotCustomPrompt && (
                            <button
                              type="button"
                              onClick={() => onChangeSlotCustomPrompt(selectedCoordKey, '')}
                              className="text-[11px] text-slate-400 hover:text-red-300 cursor-pointer whitespace-nowrap"
                            >
                              清空
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        id="tile-append-prompt"
                        value={slotCustomPrompt}
                        onChange={(e) => onChangeSlotCustomPrompt(selectedCoordKey, e.target.value)}
                        rows={3}
                        placeholder="输入本次追加的地形、建筑或元素（如：左侧竹林溪流与青石小桥；拖动右下角可拉长）..."
                        className="w-full min-h-[72px] p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-100 leading-relaxed resize-y"
                      />
                    </div>

                    {/* Box 3: Negative Prompt (Always Visible, Resizable & Persisted, with explicit downgrade warning) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="tile-negative-prompt"
                          className="text-xs font-medium text-slate-200 flex items-center gap-1.5"
                        >
                          <span>负向提示词</span>
                          <span className="text-[10px] font-normal text-slate-400">
                            · 全局保留
                          </span>
                        </label>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => onChangeNegativePrompt(DEFAULT_NEGATIVE_PROMPT)}
                            className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
                          >
                            恢复默认
                          </button>
                          {negativePrompt && (
                            <button
                              type="button"
                              onClick={() => onChangeNegativePrompt('')}
                              className="text-[11px] text-slate-400 hover:text-red-300 cursor-pointer whitespace-nowrap"
                            >
                              清空
                            </button>
                          )}
                        </div>
                      </div>
                      {engineMode === 'comfyui' &&
                        isWorkflowJsonValid &&
                        capabilityReport.negativePromptSupport !== 'native_text' && (
                          <div className="px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200/95 leading-relaxed flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                            <span>
                              {capabilityReport.negativeSupportReason ||
                                '当前工作流无独立负向节点，负向词未直接注入采样条件。'}
                            </span>
                          </div>
                        )}
                      <textarea
                        id="tile-negative-prompt"
                        value={negativePrompt}
                        onChange={(e) => onChangeNegativePrompt(e.target.value)}
                        rows={3}
                        placeholder="输入不希望出现的元素（如：人物、文字、水印、边框、透视畸变、拼接缝隙；拖动右下角可拉长）..."
                        className="w-full min-h-[68px] p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs text-slate-200 leading-relaxed resize-y"
                      />
                    </div>

                    {targetCoord &&
                      Math.abs(targetCoord.col) + Math.abs(targetCoord.row) >= 2 &&
                      styleAnchorConfig.driftGuardEnabled &&
                      (styleAnchorConfig.source === 'disabled' ||
                        (engineMode === 'comfyui' && !capabilityReport.hasStyleReferenceNode)) && (
                        <div className="px-2.5 py-1.5 rounded bg-sky-500/10 border border-sky-500/25 text-[10px] text-sky-200/90 leading-relaxed">
                          已外扩至第 {Math.abs(targetCoord.col) + Math.abs(targetCoord.row)} 圈：建议保持“重叠区色彩校正”开启，或在工作流中接入风格参考节点锁定中心主图以防画风漂移。
                        </div>
                      )}

                    {/* Sanitized Final Prompt Preview Toggle */}
                    <div className="flex items-center justify-end text-[11px]">
                      <button
                        type="button"
                        onClick={() => setShowPromptPreview((v) => !v)}
                        className="text-teal-400 hover:text-teal-300 cursor-pointer whitespace-nowrap"
                      >
                        {showPromptPreview ? '收起合并预览' : '查看清洗后最终词'}
                      </button>
                    </div>

                    {showPromptPreview && (
                      <div className="p-2.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-2 text-[11px] leading-relaxed">
                        <div>
                          <div className="text-teal-300 font-medium mb-0.5">
                            最终正向词（固定词 + 追加词 + 方向引导）：
                          </div>
                          <div className="text-slate-300 break-words font-mono-tabular">
                            {assembledPromptPreview.finalPositive || '（空）'}
                          </div>
                        </div>
                        <div className="pt-1.5 border-t border-slate-800/80">
                          <div className="text-slate-400 font-medium mb-0.5">最终负向词：</div>
                          <div className="text-slate-400 break-words font-mono-tabular">
                            {assembledPromptPreview.finalNegative || '（空）'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 2:1 Edge Continuity Guide Controls */}
                {!(selectedTile?.col === 0 && selectedTile?.row === 0) && (
                  <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                        <Route className="w-3.5 h-3.5 text-amber-400" />
                        <span>2:1 斜向走向引导线</span>
                      </span>
                      {selectedSlotGuides.length > 0 && (
                        <button
                          type="button"
                          onClick={onClearSelectedSlotGuides}
                          className="text-[11px] text-slate-400 hover:text-red-300 cursor-pointer"
                        >
                          清空 ({selectedSlotGuides.length})
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {(Object.keys(GUIDE_KIND_META) as GuideKind[]).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => onChangeGuideKind(kind)}
                          className={`flex-1 h-7 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                            activeGuideKind === kind
                              ? 'bg-slate-800 text-slate-100 ring-1 ring-slate-600'
                              : 'bg-transparent text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {GUIDE_KIND_META[kind].label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={onToggleDrawingGuide}
                      className={`w-full h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                        isDrawingGuide
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                      }`}
                    >
                      {isDrawingGuide ? '正在画布绘制引导线（点击结束）' : '在当前槽位绘制斜向引导线'}
                    </button>
                  </div>
                )}

                {/* Cropped Overlap Reference & Mask Previews */}
                {!(selectedTile?.col === 0 && selectedTile?.row === 0) && (
                  <div className="space-y-2 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-300">
                        {workflowHasPadNode && compositePreview?.comfyPadContext
                          ? '上传至 ComfyUI 的边缘上下文'
                          : '重叠参考图 & 遮罩核对'}
                      </span>
                      {compositePreview && (
                        <span className="text-[10px] font-mono-tabular text-slate-500">
                          {workflowHasPadNode && compositePreview.comfyPadContext
                            ? `输入 ${compositePreview.comfyPadContext.sourceWidth}×${compositePreview.comfyPadContext.sourceHeight} → 扩边 ${compositePreview.comfyPadContext.totalWidth}×${compositePreview.comfyPadContext.totalHeight}`
                            : `推理 ${compositePreview.inferWidth}×${compositePreview.inferHeight}`}
                        </span>
                      )}
                      {isComputingComposite && (
                        <Loader2 className="w-3.5 h-3.5 text-teal-400 animate-spin" />
                      )}
                    </div>

                    {compositePreview ? (
                      workflowHasPadNode && compositePreview.comfyPadContext ? (
                        <div className="space-y-2">
                          <div className="px-2.5 py-1.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 leading-relaxed">
                            扩边直传模式：截取主图相邻真实边缘（无死灰底）→ 自动设置扩边像素（
                            {compositePreview.comfyPadContext.padLeft > 0
                              ? `左 +${compositePreview.comfyPadContext.padLeft}px`
                              : compositePreview.comfyPadContext.padRight > 0
                                ? `右 +${compositePreview.comfyPadContext.padRight}px`
                                : compositePreview.comfyPadContext.padTop > 0
                                  ? `上 +${compositePreview.comfyPadContext.padTop}px`
                                  : `下 +${compositePreview.comfyPadContext.padBottom}px`}
                            ）→ 出图后精准裁切拼接分块。
                          </div>
                          <div className="space-y-1">
                            <div className="rounded-md overflow-hidden border border-slate-800 bg-[#0B0F17] aspect-video">
                              <img
                                src={compositePreview.comfyPadContext.sourceDataUrl}
                                alt="上传至 ComfyUI 的主图边缘上下文"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-400">
                              <span>主图边缘上下文（实传图）</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleDownloadDataUrl(
                                    compositePreview.comfyPadContext!.sourceDataUrl,
                                    `ctx_${targetCoord!.col}_${targetCoord!.row}.png`
                                  )
                                }
                                className="text-teal-400 hover:text-teal-300 cursor-pointer"
                              >
                                下载
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="px-2.5 py-1.5 rounded bg-[#0B0F17] border border-slate-800 text-[11px] text-teal-300/95">
                            {engineMode === 'comfyui'
                              ? `${compositePreview.maskLegend} · 已启用主图色调柔化延展（无死灰底）`
                              : compositePreview.maskLegend}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="rounded-md overflow-hidden border border-slate-800 bg-[#0B0F17] aspect-video">
                                <img
                                  src={
                                    engineMode === 'comfyui'
                                      ? compositePreview.comfyInpaintReferenceDataUrl
                                      : compositePreview.referenceDataUrl
                                  }
                                  alt="边缘重叠参考图"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                <span>{engineMode === 'comfyui' ? '无缝色调参考图' : '重叠参考图'}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadDataUrl(
                                      engineMode === 'comfyui'
                                        ? compositePreview.comfyInpaintReferenceDataUrl
                                        : compositePreview.referenceDataUrl,
                                      `ref_${targetCoord!.col}_${targetCoord!.row}.png`
                                    )
                                  }
                                  className="text-teal-400 hover:text-teal-300 cursor-pointer"
                                >
                                  下载
                                </button>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="rounded-md overflow-hidden border border-slate-800 bg-[#0B0F17] aspect-video">
                                <img
                                  src={compositePreview.maskDataUrl}
                                  alt="扩图遮罩图"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                <span>扩图遮罩</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadDataUrl(
                                      compositePreview.maskDataUrl,
                                      `mask_${targetCoord!.col}_${targetCoord!.row}.png`
                                    )
                                  }
                                  className="text-teal-400 hover:text-teal-300 cursor-pointer"
                                >
                                  下载
                                </button>
                              </div>
                            </div>
                          </div>

                          <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[#0B0F17] border border-slate-800/80 cursor-pointer">
                            <span className="text-[11px] text-slate-400">
                              反转遮罩极性（适配黑区重绘工作流）
                            </span>
                            <input
                              type="checkbox"
                              checked={Boolean(comfyConfig.invertMask)}
                              onChange={(e) =>
                                onChangeComfyConfig({ ...comfyConfig, invertMask: e.target.checked })
                              }
                              className="accent-teal-500 w-3.5 h-3.5 cursor-pointer"
                            />
                          </label>
                        </div>
                      )
                    ) : (
                      <div className="text-xs text-slate-500 py-2">暂无相邻重叠参考区域。</div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div className="space-y-2 pt-2 border-t border-slate-800/80">
                  {!(selectedTile?.col === 0 && selectedTile?.row === 0) && (
                    <div className="flex items-center gap-2">
                      {selectedTile?.status === 'generating' ? (
                        <button
                          type="button"
                          onClick={() => onCancelTileGeneration(selectedTile.key)}
                          className="flex-1 h-9 px-3 rounded-lg bg-red-500/85 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <StopIcon className="w-3.5 h-3.5" />
                          <span>取消生成</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onGenerateSelectedSlot(targetCoord!.col, targetCoord!.row)}
                          className="flex-1 h-9 px-3 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          <span>
                            {selectedTile?.status === 'generated' ? '重抽候选版' : '扩图'} (
                            {engineMode === 'comfyui' ? 'ComfyUI' : 'Nano Banana'})
                          </span>
                        </button>
                      )}

                      {selectedSlot && (
                        <button
                          type="button"
                          onClick={() => onToggleQueueSlot(selectedSlot.key)}
                          title={
                            queuedSlotKeys.includes(selectedSlot.key) ? '移出队列' : '加入批量队列'
                          }
                          className={`h-9 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                            queuedSlotKeys.includes(selectedSlot.key)
                              ? 'bg-teal-500/15 border-teal-500/50 text-teal-300'
                              : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          <ListPlus className="w-3.5 h-3.5" />
                          <span>{queuedSlotKeys.includes(selectedSlot.key) ? '已入队' : '入队'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {engineMode === 'comfyui' &&
                    !(selectedTile?.col === 0 && selectedTile?.row === 0) &&
                    targetCoord && (
                      <button
                        type="button"
                        disabled={isPullingComfyOutput || selectedTile?.status === 'generating'}
                        onClick={() => onPullLatestComfyOutput(targetCoord.col, targetCoord.row)}
                        className="w-full h-8 px-3 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 disabled:opacity-45 border border-teal-500/35 text-teal-300 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isPullingComfyOutput ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isPullingComfyOutput
                            ? '正在从 ComfyUI 拉取最新出图...'
                            : '从 ComfyUI 拉取最新出图回填'}
                        </span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => manualTileInputRef.current?.click()}
                    className="w-full h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-slate-300" />
                    <span>
                      {selectedTile?.col === 0 && selectedTile?.row === 0
                        ? '替换中心主图 (0, 0)'
                        : '手动导入图片回填'}
                    </span>
                  </button>

                  {selectedTile && !(selectedTile.col === 0 && selectedTile.row === 0) && (
                    <button
                      type="button"
                      onClick={() => onDeleteTile(selectedTile.key)}
                      className="w-full h-8 px-3 rounded-lg bg-transparent hover:bg-red-500/10 border border-slate-800 hover:border-red-500/40 text-slate-400 hover:text-red-300 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除此分块</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          /* TAB 3: PRIORITY BATCH QUEUE */
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  邻边优先批量扩图队列
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  运行 {activeRunningKeys.length}/{maxConcurrency}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                在画布中按住 <code className="font-mono-tabular text-teal-300">Shift + 点击</code>{' '}
                多选待扩槽位，队列自动优先生成已知相邻边最多的夹角块。
              </p>
            </div>

            <div className="flex items-center gap-2">
              {isQueueRunning || activeRunningKeys.length > 0 ? (
                <button
                  type="button"
                  onClick={onStopAllGeneration}
                  className="flex-1 h-8 px-3 rounded-md bg-red-500/85 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <StopIcon className="w-3.5 h-3.5" />
                  <span>中止全部任务</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={queuedSlotKeys.length === 0}
                  onClick={onStartQueue}
                  className="flex-1 h-8 px-3 rounded-md bg-teal-500 hover:bg-teal-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>启动队列 ({queuedSlotKeys.length})</span>
                </button>
              )}

              <button
                type="button"
                disabled={queuedSlotKeys.length === 0}
                onClick={onClearQueue}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 text-xs cursor-pointer disabled:cursor-not-allowed"
              >
                清空
              </button>
            </div>

            <button
              type="button"
              disabled={expansionSlots.length === 0}
              onClick={onEnqueueAllFrontierSlots}
              className="w-full h-8 px-3 rounded-md bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
            >
              <ListPlus className="w-3.5 h-3.5 text-teal-400" />
              <span>一键加入当前全部外圈槽位 ({expansionSlots.length})</span>
            </button>

            <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
              {prioritizedQueueSlots.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  队列为空。按住 Shift 点击画布待扩槽位即可批量加入。
                </div>
              ) : (
                prioritizedQueueSlots.map((slot, idx) => {
                  const isRunning = activeRunningKeys.includes(slot.key);
                  return (
                    <div
                      key={slot.key}
                      className="px-2.5 py-2 rounded-md bg-[#0B0F17] border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono-tabular text-slate-200 flex items-center gap-2">
                          <span className="text-slate-500">#{idx + 1}</span>
                          <span>
                            ({slot.col}, {slot.row})
                          </span>
                          {isRunning && (
                            <Loader2 className="w-3 h-3 text-teal-400 animate-spin" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {slot.cardinalNeighborCount} 正交邻边 · {slot.neighbors.length} 总锚点
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleQueueSlot(slot.key)}
                        className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
