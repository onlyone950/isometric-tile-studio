import React, { useRef } from 'react';
import { Download, FolderOpen, ImagePlus, Save, Sparkles } from 'lucide-react';
import { SubdivisionMode } from '../types/map';
import { TileMetrics } from '../utils/tileGeometry';

interface TopToolbarProps {
  subdivisionMode: SubdivisionMode;
  onChangeSubdivisionMode: (mode: SubdivisionMode) => void;
  overlapX: number;
  overlapY: number;
  onChangeOverlapX: (val: number) => void;
  onChangeOverlapY: (val: number) => void;
  metrics: TileMetrics;
  hasTiles: boolean;
  tileCount: number;
  onImportCenterImage: (file: File) => void;
  onLoadSampleImage: () => void;
  onSaveProject: () => void;
  onLoadProject: (file: File) => void;
  onOpenExportModal: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  subdivisionMode,
  onChangeSubdivisionMode,
  overlapX,
  overlapY,
  onChangeOverlapX,
  onChangeOverlapY,
  metrics,
  hasTiles,
  tileCount,
  onImportCenterImage,
  onLoadSampleImage,
  onSaveProject,
  onLoadProject,
  onOpenExportModal,
}) => {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="h-14 shrink-0 bg-[#0F1522] border-b border-slate-800/90 px-4 flex items-center justify-between gap-4 select-none z-20">
      {/* Zone 1: Brand Title */}
      <div className="flex items-center shrink-0">
        <span className="font-display text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          尘劫 · 等距地图工坊
        </span>
      </div>

      {/* Zone 2: Core Map Import, Subdivision, Overlap, & Project Save/Load */}
      <div className="flex items-center gap-3.5 min-w-0 overflow-x-auto py-1">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportCenterImage(file);
            e.target.value = '';
          }}
          className="hidden"
        />
        <input
          ref={projectInputRef}
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onLoadProject(file);
            e.target.value = '';
          }}
          className="hidden"
        />

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="h-8 px-2.5 rounded-md bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700/80 text-slate-100 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5 text-teal-400" />
            <span>导入主图</span>
          </button>

          <button
            type="button"
            onClick={onLoadSampleImage}
            className="h-8 px-2 rounded-md bg-transparent hover:bg-slate-800/70 border border-slate-800 text-slate-300 hover:text-slate-100 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="加载内置《尘劫》外门古风庭院 2:1 等距示例主图"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>示例图</span>
          </button>
        </div>

        <div className="h-5 w-px bg-slate-800 shrink-0" />

        {/* Subdivision Selector (4 / 8 / 12) */}
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="subdivision-select" className="text-xs text-slate-400 whitespace-nowrap">
            扩图细分
          </label>
          <select
            id="subdivision-select"
            value={subdivisionMode}
            onChange={(e) => onChangeSubdivisionMode(Number(e.target.value) as SubdivisionMode)}
            className="h-8 px-2 rounded-md bg-[#0B0F17] border border-slate-800 focus:border-teal-500/70 focus:outline-none text-xs font-medium text-slate-200 cursor-pointer"
          >
            <option value={4}>4 分扩图 (上下左右)</option>
            <option value={8}>8 分扩图 (九宫格外圈)</option>
            <option value={12}>12 分精细扩图 (半幅子块)</option>
          </select>
        </div>

        <div className="h-5 w-px bg-slate-800 shrink-0" />

        {/* Horizontal Overlap Slider */}
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="overlap-x-slider" className="text-xs text-slate-400 whitespace-nowrap">
            左右重叠
          </label>
          <input
            id="overlap-x-slider"
            type="range"
            min={5}
            max={35}
            step={1}
            value={overlapX}
            onChange={(e) => onChangeOverlapX(Number(e.target.value))}
            className="studio-slider w-20 cursor-pointer"
          />
          <span className="font-mono-tabular text-xs text-slate-200 w-[76px] whitespace-nowrap">
            {overlapX}% <span className="text-slate-500">· {metrics.overlapPxX}px</span>
          </span>
        </div>

        {/* Vertical Overlap Slider */}
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="overlap-y-slider" className="text-xs text-slate-400 whitespace-nowrap">
            上下重叠
          </label>
          <input
            id="overlap-y-slider"
            type="range"
            min={5}
            max={35}
            step={1}
            value={overlapY}
            onChange={(e) => onChangeOverlapY(Number(e.target.value))}
            className="studio-slider w-20 cursor-pointer"
          />
          <span className="font-mono-tabular text-xs text-slate-200 w-[76px] whitespace-nowrap">
            {overlapY}% <span className="text-slate-500">· {metrics.overlapPxY}px</span>
          </span>
        </div>

        <div className="h-5 w-px bg-slate-800 shrink-0" />

        {/* Project Save / Load */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onSaveProject}
            disabled={!hasTiles}
            title="保存完整工程状态 (.project.json)"
            className="h-8 px-2.5 rounded-md bg-transparent hover:bg-slate-800/80 disabled:opacity-40 border border-slate-800 text-slate-300 hover:text-slate-100 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存状态</span>
          </button>
          <button
            type="button"
            onClick={() => projectInputRef.current?.click()}
            title="加载已有工程存档 (.project.json)"
            className="h-8 px-2.5 rounded-md bg-transparent hover:bg-slate-800/80 border border-slate-800 text-slate-300 hover:text-slate-100 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>加载状态</span>
          </button>
        </div>
      </div>

      {/* Zone 3: Primary Export CTA */}
      <div className="flex items-center gap-3 shrink-0">
        {hasTiles && (
          <span className="hidden 2xl:inline text-xs text-slate-400 font-mono-tabular whitespace-nowrap shrink-0">
            {tileCount} 块 · {metrics.tileWidth}×{metrics.tileHeight}
          </span>
        )}
        <button
          type="button"
          onClick={onOpenExportModal}
          disabled={!hasTiles}
          className="h-8 px-3.5 rounded-md bg-teal-500 hover:bg-teal-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5" />
          <span>导出 Unity 包</span>
        </button>
      </div>
    </header>
  );
};
