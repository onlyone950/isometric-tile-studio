import React from 'react';
import {
  Brush,
  Check,
  Eye,
  EyeOff,
  Focus,
  Hand,
  Loader2,
  MapPin,
  MousePointer2,
  Package,
  Pencil,
  Pentagon,
  Redo2,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  AnnotationRegion,
  DrawTool,
  ExtractedProp,
  InteractivePoint,
  LAYER_CONFIGS,
  LAYER_MAP,
  LayerId,
} from '../types/map';

interface LeftAnnotationPanelProps {
  activeTool: DrawTool;
  onChangeTool: (tool: DrawTool) => void;
  activeLayerId: LayerId;
  onChangeLayer: (layerId: LayerId) => void;
  layerVisibility: Record<LayerId, boolean>;
  onToggleLayerVisibility: (layerId: LayerId) => void;
  isolatedLayerId: LayerId | null;
  onToggleIsolateLayer: (layerId: LayerId) => void;
  regions: AnnotationRegion[];
  points: InteractivePoint[];
  props: ExtractedProp[];
  selectedRegionId: string | null;
  selectedPointId: string | null;
  selectedPropId: string | null;
  onSelectRegion: (id: string | null) => void;
  onSelectPoint: (id: string | null) => void;
  onSelectProp: (id: string | null) => void;
  onUpdateRegion: (id: string, patch: Partial<AnnotationRegion>) => void;
  onUpdatePoint: (id: string, patch: Partial<InteractivePoint>) => void;
  onUpdateProp: (id: string, patch: Partial<ExtractedProp>) => void;
  onDeleteRegion: (id: string) => void;
  onDeletePoint: (id: string) => void;
  onDeleteProp: (id: string) => void;
  onExtractPropFromRegion: (regionId: string) => void;
  onInpaintPropHole: (propId: string) => void;
  isProcessingProp: boolean;
  // Point tool defaults
  defaultPointTag: string;
  onChangeDefaultPointTag: (val: string) => void;
  // Inpaint brush controls
  brushRadius: number;
  onChangeBrushRadius: (val: number) => void;
  inpaintPrompt: string;
  onChangeInpaintPrompt: (val: string) => void;
  hasInpaintStrokes: boolean;
  isRunningSeamInpaint: boolean;
  onRunSeamInpaint: () => void;
  onCancelSeamInpaint: () => void;
  onClearInpaintStrokes: () => void;
  // History & Polygon Draft
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  polygonDraftCount: number;
  onClosePolygonDraft: () => void;
  onCancelDraft: () => void;
}

const TOOL_ITEMS: Array<{
  id: DrawTool;
  label: string;
  hint: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'pan', label: '浏览', hint: '平移画布、Shift多选扩图槽位', icon: Hand },
  { id: 'select', label: '选择', hint: '点选区域/点位编辑标签与 Y-Sort 基点', icon: MousePointer2 },
  { id: 'rect', label: '矩形', hint: '点击起点与终点两次完成绘制', icon: Square },
  { id: 'polygon', label: '多边形', hint: '连续点击顶点，按 C 或双击闭合', icon: Pentagon },
  { id: 'freehand', label: '自由画', hint: '按住左键拖动生成平滑闭合区域', icon: Pencil },
  { id: 'point', label: '点位', hint: '点击画布放置传送/NPC/采集交互点', icon: MapPin },
  { id: 'inpaint', label: '修补刷', hint: '涂抹两块接缝处后一键局部重绘', icon: Brush },
];

const SHAPE_LABEL: Record<AnnotationRegion['shapeType'], string> = {
  rect: '矩形',
  polygon: '多边形',
  freehand: '自由',
};

const POINT_TAG_PRESETS = ['Teleport_Gate', 'NPC_Spawn', 'Spirit_Herb', 'Spirit_Zone'];

export const LeftAnnotationPanel: React.FC<LeftAnnotationPanelProps> = ({
  activeTool,
  onChangeTool,
  activeLayerId,
  onChangeLayer,
  layerVisibility,
  onToggleLayerVisibility,
  isolatedLayerId,
  onToggleIsolateLayer,
  regions,
  points,
  props,
  selectedRegionId,
  selectedPointId,
  selectedPropId,
  onSelectRegion,
  onSelectPoint,
  onSelectProp,
  onUpdateRegion,
  onUpdatePoint,
  onUpdateProp,
  onDeleteRegion,
  onDeletePoint,
  onDeleteProp,
  onExtractPropFromRegion,
  onInpaintPropHole,
  isProcessingProp,
  defaultPointTag,
  onChangeDefaultPointTag,
  brushRadius,
  onChangeBrushRadius,
  inpaintPrompt,
  onChangeInpaintPrompt,
  hasInpaintStrokes,
  isRunningSeamInpaint,
  onRunSeamInpaint,
  onCancelSeamInpaint,
  onClearInpaintStrokes,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  polygonDraftCount,
  onClosePolygonDraft,
  onCancelDraft,
}) => {
  const activeToolMeta = TOOL_ITEMS.find((t) => t.id === activeTool)!;
  const activeLayerMeta = LAYER_MAP[activeLayerId];
  const activeLayerRegions = regions.filter((r) => r.layerId === activeLayerId);

  const selectedRegion = regions.find((r) => r.id === selectedRegionId) ?? null;
  const selectedPoint = points.find((p) => p.id === selectedPointId) ?? null;
  const selectedProp = props.find((p) => p.id === selectedPropId) ?? null;

  return (
    <aside className="w-[280px] shrink-0 bg-[#0F1522] border-r border-slate-800/90 flex flex-col h-full overflow-hidden select-none">
      {/* Header + Undo/Redo */}
      <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between shrink-0">
        <h2 className="font-display text-sm font-semibold text-slate-100">区域绘制与分层</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="撤回 (Ctrl+Z)"
            className="w-7 h-7 rounded flex items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="重做 (Ctrl+Y)"
            className="w-7 h-7 rounded flex items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 7 Drawing Tools */}
      <div className="p-3 border-b border-slate-800/80 space-y-2 shrink-0">
        <div className="grid grid-cols-4 gap-1 bg-[#0B0F17] p-1 rounded-lg border border-slate-800/80">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeTool(item.id)}
                title={`${item.label}：${item.hint}`}
                className={`py-1.5 px-1 rounded-md flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-teal-500/15 text-teal-300 ring-1 ring-teal-500/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed px-0.5">{activeToolMeta.hint}</p>

        {/* Polygon Draft Helper */}
        {activeTool === 'polygon' && polygonDraftCount > 0 && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={onClosePolygonDraft}
              disabled={polygonDraftCount < 3}
              className="flex-1 h-7 px-2 rounded bg-teal-500 hover:bg-teal-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-medium flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
            >
              <Check className="w-3.5 h-3.5" />
              <span>闭合 (C) · {polygonDraftCount}点</span>
            </button>
            <button
              type="button"
              onClick={onCancelDraft}
              title="取消绘制 (Esc)"
              className="h-7 px-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Point Tool Tag Presets */}
        {activeTool === 'point' && (
          <div className="space-y-1.5 pt-1">
            <input
              type="text"
              value={defaultPointTag}
              onChange={(e) => onChangeDefaultPointTag(e.target.value)}
              placeholder="默认点位标签 (如 Teleport_Gate)"
              className="w-full h-7 px-2 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-[11px] font-mono-tabular text-slate-200"
            />
            <div className="flex flex-wrap gap-1">
              {POINT_TAG_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangeDefaultPointTag(preset)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular transition-colors cursor-pointer ${
                    defaultPointTag === preset
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Seam Inpaint Brush Controls */}
        {activeTool === 'inpaint' && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">笔刷半径</span>
              <input
                type="range"
                min={12}
                max={72}
                step={2}
                value={brushRadius}
                onChange={(e) => onChangeBrushRadius(Number(e.target.value))}
                className="studio-slider flex-1 cursor-pointer"
              />
              <span className="text-[11px] font-mono-tabular text-slate-200 w-10 text-right">
                {brushRadius}px
              </span>
            </div>
            <input
              type="text"
              value={inpaintPrompt}
              onChange={(e) => onChangeInpaintPrompt(e.target.value)}
              placeholder="局部接缝提示词 (如 seamless stone path)"
              className="w-full h-7 px-2 rounded bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-[11px] text-slate-200"
            />
            <div className="flex items-center gap-1.5">
              {isRunningSeamInpaint ? (
                <button
                  type="button"
                  onClick={onCancelSeamInpaint}
                  className="flex-1 h-7 px-2 rounded bg-red-500/85 hover:bg-red-500 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>中止重绘</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!hasInpaintStrokes}
                  onClick={onRunSeamInpaint}
                  className="flex-1 h-7 px-2 rounded bg-teal-500 hover:bg-teal-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>跨缝局部重绘</span>
                </button>
              )}
              <button
                type="button"
                disabled={!hasInpaintStrokes || isRunningSeamInpaint}
                onClick={onClearInpaintStrokes}
                className="h-7 px-2 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 text-xs cursor-pointer disabled:cursor-not-allowed"
              >
                清空
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 5 Layer Switcher */}
      <div className="p-3 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center justify-between mb-1.5 px-0.5">
          <span className="text-xs font-medium text-slate-300">五大图层 (1~5)</span>
          <span className="text-[11px] font-mono-tabular text-slate-500">
            {regions.length} 区域 · {points.length} 点位
          </span>
        </div>

        <div className="space-y-0.5">
          {LAYER_CONFIGS.map((layer) => {
            const regCount = regions.filter((r) => r.layerId === layer.id).length;
            const extraCount = layer.id === 'triggers' ? points.length : 0;
            const totalCount = regCount + extraCount;
            const isSelected = activeLayerId === layer.id;
            const isVisible = layerVisibility[layer.id];
            const isIsolated = isolatedLayerId === layer.id;

            return (
              <div
                key={layer.id}
                onClick={() => onChangeLayer(layer.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onChangeLayer(layer.id);
                  }
                }}
                className={`px-2 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-800/90 text-slate-100 ring-1 ring-slate-700'
                    : 'text-slate-300 hover:bg-slate-800/45'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[10px] font-mono-tabular text-slate-500 w-3 shrink-0">
                    {layer.shortcut}
                  </span>
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: layer.strokeColor }}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-medium truncate">{layer.name}</span>
                  <span className="text-[11px] font-mono-tabular text-slate-400">{totalCount}</span>
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onToggleIsolateLayer(layer.id)}
                    title={isIsolated ? '取消聚焦' : '高亮聚焦此图层'}
                    className={`w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer ${
                      isIsolated
                        ? 'text-teal-300 bg-teal-500/15'
                        : 'text-slate-500 hover:text-slate-200 hover:bg-slate-700/60'
                    }`}
                  >
                    <Focus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLayerVisibility(layer.id)}
                    title={isVisible ? '隐藏此图层' : '显示此图层'}
                    className={`w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer ${
                      isVisible
                        ? 'text-slate-400 hover:text-slate-100 hover:bg-slate-700/60'
                        : 'text-slate-600 hover:text-slate-300 hover:bg-slate-700/60'
                    }`}
                  >
                    {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scrollable Items List + Selected Item Inspector */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-3.5 py-2 flex items-center justify-between border-b border-slate-800/60 shrink-0">
          <span className="text-xs font-medium text-slate-300">{activeLayerMeta.name}元素</span>
          <span className="text-[11px] font-mono-tabular text-slate-500">
            独立物件 {props.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {/* Interactive Points when triggers layer is active */}
          {activeLayerId === 'triggers' &&
            points.map((pt) => {
              const isSelected = selectedPointId === pt.id;
              return (
                <div
                  key={pt.id}
                  onClick={() => onSelectPoint(isSelected ? null : pt.id)}
                  className={`px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-slate-800 text-slate-100 ring-1 ring-emerald-500/40'
                      : 'text-slate-300 hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate flex items-center gap-1.5">
                      <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span className="truncate">{pt.name}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                      {pt.tag}
                      {pt.customId ? ` · ${pt.customId}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePoint(pt.id);
                    }}
                    className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-red-400 hover:bg-red-500/10 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

          {/* Regions in active layer */}
          {activeLayerRegions.map((reg) => {
            const isSelected = selectedRegionId === reg.id;
            return (
              <div
                key={reg.id}
                onClick={() => onSelectRegion(isSelected ? null : reg.id)}
                className={`px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-800 text-slate-100 ring-1 ring-teal-500/40'
                    : 'text-slate-300 hover:bg-slate-800/50'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{reg.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                    {SHAPE_LABEL[reg.shapeType]} · {reg.points.length}点
                    {reg.tag ? ` · ${reg.tag}` : ''}
                    {reg.tileKey ? ` · (${reg.tileKey})` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteRegion(reg.id);
                  }}
                  className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-red-400 hover:bg-red-500/10 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}

          {/* Extracted Props list */}
          {props.length > 0 && (
            <div className="pt-2 mt-2 border-t border-slate-800/70 space-y-1">
              <div className="px-1 text-[11px] font-medium text-slate-400 flex items-center gap-1">
                <Package className="w-3 h-3 text-amber-400" />
                <span>已剥离独立物件 ({props.length})</span>
              </div>
              {props.map((prop) => {
                const isSelected = selectedPropId === prop.id;
                return (
                  <div
                    key={prop.id}
                    onClick={() => onSelectProp(isSelected ? null : prop.id)}
                    className={`px-2 py-1.5 rounded-md flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-slate-800 text-slate-100 ring-1 ring-amber-500/50'
                        : 'text-slate-300 hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={prop.imageDataUrl}
                        alt={prop.name}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded bg-[#0B0F17] border border-slate-700 object-contain shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{prop.name}</div>
                        <div className="text-[10px] text-slate-500 font-mono-tabular">
                          {prop.width}×{prop.height} · Y:{Math.round(prop.pivotY)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteProp(prop.id);
                      }}
                      className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-red-400 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {activeLayerRegions.length === 0 &&
            (activeLayerId !== 'triggers' || points.length === 0) &&
            props.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-slate-500 leading-relaxed">
                当前图层暂无元素。使用上方工具在画布上标注。
              </div>
            )}
        </div>

        {/* Selected Region / Point / Prop Property Editor */}
        {selectedRegion && (
          <div className="p-3 border-t border-slate-800 bg-[#0B0F17]/90 space-y-2 shrink-0">
            <div className="text-[11px] font-medium text-slate-300 flex items-center justify-between">
              <span>选中区域属性</span>
              <span className="font-mono-tabular text-slate-500">
                UUID:{selectedRegion.uuid.slice(0, 6)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={selectedRegion.name}
                onChange={(e) => onUpdateRegion(selectedRegion.id, { name: e.target.value })}
                placeholder="名称"
                className="h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-200 focus:border-teal-500/70 focus:outline-none"
              />
              <input
                type="text"
                value={selectedRegion.tag || ''}
                onChange={(e) => onUpdateRegion(selectedRegion.id, { tag: e.target.value })}
                placeholder="Tag (如 Spirit_Zone)"
                className="h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] font-mono-tabular text-slate-200 focus:border-teal-500/70 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={selectedRegion.customId || ''}
                onChange={(e) => onUpdateRegion(selectedRegion.id, { customId: e.target.value })}
                placeholder="Custom ID"
                className="h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] font-mono-tabular text-slate-200 focus:border-teal-500/70 focus:outline-none"
              />
              <label className="flex items-center gap-1 h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-400">
                <span>Y基点</span>
                <input
                  type="number"
                  value={Math.round(selectedRegion.pivotY ?? 0)}
                  onChange={(e) =>
                    onUpdateRegion(selectedRegion.id, { pivotY: Number(e.target.value) })
                  }
                  className="w-full bg-transparent text-right font-mono-tabular text-slate-200 focus:outline-none"
                />
              </label>
            </div>

            {(selectedRegion.layerId === 'occlusion' || selectedRegion.layerId === 'topmost') && (
              <button
                type="button"
                disabled={isProcessingProp}
                onClick={() => onExtractPropFromRegion(selectedRegion.id)}
                className="w-full h-7 px-2.5 rounded bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {isProcessingProp ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Scissors className="w-3.5 h-3.5" />
                )}
                <span>裁切为独立物件 (Extract Prop)</span>
              </button>
            )}
          </div>
        )}

        {selectedPoint && !selectedRegion && (
          <div className="p-3 border-t border-slate-800 bg-[#0B0F17]/90 space-y-2 shrink-0">
            <div className="text-[11px] font-medium text-emerald-300 flex items-center justify-between">
              <span>交互点位属性</span>
              <span className="font-mono-tabular text-slate-500">
                ({Math.round(selectedPoint.x)}, {Math.round(selectedPoint.y)})
              </span>
            </div>
            <input
              type="text"
              value={selectedPoint.name}
              onChange={(e) => onUpdatePoint(selectedPoint.id, { name: e.target.value })}
              placeholder="点位名称 (如 山门传送点)"
              className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-200 focus:border-teal-500/70 focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={selectedPoint.tag}
                onChange={(e) => onUpdatePoint(selectedPoint.id, { tag: e.target.value })}
                placeholder="Tag"
                className="h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] font-mono-tabular text-slate-200 focus:border-teal-500/70 focus:outline-none"
              />
              <input
                type="text"
                value={selectedPoint.customId}
                onChange={(e) => onUpdatePoint(selectedPoint.id, { customId: e.target.value })}
                placeholder="Custom ID"
                className="h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] font-mono-tabular text-slate-200 focus:border-teal-500/70 focus:outline-none"
              />
            </div>
          </div>
        )}

        {selectedProp && !selectedRegion && !selectedPoint && (
          <div className="p-3 border-t border-slate-800 bg-[#0B0F17]/90 space-y-2 shrink-0">
            <div className="text-[11px] font-medium text-amber-300 flex items-center justify-between">
              <span>独立物件 Y-Sort 设置</span>
              <span className="font-mono-tabular text-slate-500">
                {selectedProp.width}×{selectedProp.height}
              </span>
            </div>
            <input
              type="text"
              value={selectedProp.name}
              onChange={(e) => onUpdateProp(selectedProp.id, { name: e.target.value })}
              className="w-full h-7 px-2 rounded bg-[#0F1522] border border-slate-800 text-[11px] text-slate-200 focus:border-teal-500/70 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400 whitespace-nowrap">底部基点 Y</span>
              <input
                type="range"
                min={selectedProp.y}
                max={selectedProp.y + selectedProp.height}
                step={1}
                value={Math.round(selectedProp.pivotY)}
                onChange={(e) => onUpdateProp(selectedProp.id, { pivotY: Number(e.target.value) })}
                className="studio-slider flex-1 cursor-pointer"
              />
              <span className="text-[11px] font-mono-tabular text-slate-200 w-10 text-right">
                {Math.round(selectedProp.pivotY - selectedProp.y)}
              </span>
            </div>
            <button
              type="button"
              disabled={isProcessingProp}
              onClick={() => onInpaintPropHole(selectedProp.id)}
              className="w-full h-7 px-2.5 rounded bg-teal-500/90 hover:bg-teal-400 disabled:opacity-50 text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {isProcessingProp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>AI 补齐下方地表空洞</span>
            </button>
          </div>
        )}
      </div>

      {/* Compact Keyboard Shortcut Footer */}
      <div className="px-3 py-2 border-t border-slate-800/80 text-[10px] text-slate-500 flex items-center justify-between font-mono-tabular shrink-0">
        <span>H 藏卡 · Tab 视图 · 1-5 层</span>
        <span>C 闭合 · Ctrl+Z</span>
      </div>
    </aside>
  );
};
