import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FolderArchive,
  Loader2,
  X,
} from 'lucide-react';
import {
  AnnotationRegion,
  ExtractedProp,
  InpaintPatch,
  InteractivePoint,
  MapTile,
  TileBlendConfig,
} from '../types/map';
import { TileMetrics } from '../utils/tileGeometry';
import {
  buildMapLayoutJson,
  downloadLayoutJsonOnly,
  exportUnityZipPackage,
  MAP_MARKER_DATA_CSHARP,
  UNITY_IMPORTER_CSHARP,
} from '../utils/unityExport';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  tiles: Record<string, MapTile>;
  regions: AnnotationRegion[];
  points: InteractivePoint[];
  props: ExtractedProp[];
  inpaintPatches: InpaintPatch[];
  metrics: TileMetrics;
  overlapX: number;
  overlapY: number;
  blendConfig?: TileBlendConfig;
  onExportSuccess: (message: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  tiles,
  regions,
  points,
  props,
  inpaintPatches,
  metrics,
  overlapX,
  overlapY,
  blendConfig,
  onExportSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'importer' | 'marker' | 'json'>('importer');
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [copiedTab, setCopiedTab] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const layout = useMemo(
    () => buildMapLayoutJson(tiles, regions, points, props, metrics, overlapX, overlapY),
    [tiles, regions, points, props, metrics, overlapX, overlapY]
  );

  const formattedJson = useMemo(() => JSON.stringify(layout, null, 2), [layout]);

  if (!isOpen) return null;

  const handleDownloadZip = async () => {
    setIsExportingZip(true);
    try {
      await exportUnityZipPackage(
        tiles,
        regions,
        points,
        props,
        inpaintPatches,
        metrics,
        overlapX,
        overlapY,
        blendConfig
      );
      onExportSuccess(
        `已导出 ${layout.tiles.length} 张真 PNG 分块、${layout.props.length} 个独立物件、${layout.points.length} 个交互点位与 Unity 增量导入脚本。`
      );
    } catch (err) {
      console.error(err);
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleDownloadJsonOnly = () => {
    downloadLayoutJsonOnly(layout);
    onExportSuccess('已下载 map_layout.json 地图结构数据。');
  };

  const handleCopyActive = () => {
    const content =
      activeTab === 'importer'
        ? UNITY_IMPORTER_CSHARP
        : activeTab === 'marker'
          ? MAP_MARKER_DATA_CSHARP
          : formattedJson;
    navigator.clipboard?.writeText(content);
    setCopiedTab(activeTab);
    window.setTimeout(() => setCopiedTab(null), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] bg-[#111827] border border-slate-800 rounded-xl flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              导出 Unity 2D 非破坏性增量数据包
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {layout.tiles.length} 分块 ({layout.subdivisionMode}分模式 · {layout.grid.cols}×
              {layout.grid.rows}) · {layout.props.length} 独立物件 · {layout.points.length}{' '}
              交互点位 · {layout.mapSize.width}×{layout.mapSize.height}px
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Layer Count Summary + Download Actions */}
        <div className="px-6 py-3.5 bg-[#0F1522] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300 font-mono-tabular">
            <span>遮挡 {layout.layers.occlusion.count}</span>
            <span className="text-slate-600">·</span>
            <span>碰撞 {layout.layers.collision.count}</span>
            <span className="text-slate-600">·</span>
            <span>调节 {layout.layers.adjustment.count}</span>
            <span className="text-slate-600">·</span>
            <span>最上 {layout.layers.topmost.count}</span>
            <span className="text-slate-600">·</span>
            <span>触发 {layout.layers.triggers.count}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadJsonOnly}
              className="h-9 px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>仅下载 JSON</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={isExportingZip}
              className="h-9 px-4 rounded-lg bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isExportingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderArchive className="w-3.5 h-3.5" />
              )}
              <span>{isExportingZip ? '正在打包 ZIP...' : '下载完整 Unity 压缩包 (.zip)'}</span>
            </button>
          </div>
        </div>

        {/* Code / JSON Preview Tabs */}
        <div className="px-6 pt-3 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('importer')}
              className={`px-3 py-2 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'importer'
                  ? 'border-teal-400 text-teal-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>IsometricMapImporter.cs</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('marker')}
              className={`px-3 py-2 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'marker'
                  ? 'border-teal-400 text-teal-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>MapMarkerData.cs</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('json')}
              className={`px-3 py-2 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'json'
                  ? 'border-teal-400 text-teal-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>map_layout.json</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyActive}
            className="mb-1.5 h-7 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedTab === activeTab ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>一键复制</span>
              </>
            )}
          </button>
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-6 bg-[#0B0F17]">
          {activeTab === 'importer' ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-300 leading-relaxed space-y-1">
                <div className="font-semibold text-slate-100">Unity 增量导入与图集配置说明：</div>
                <div>
                  1. 将压缩包内的 <code className="font-mono-tabular text-teal-300">Editor/IsometricMapImporter.cs</code> 放入 <code className="font-mono-tabular text-slate-200">Assets/Editor/</code>，将 <code className="font-mono-tabular text-teal-300">Scripts/MapMarkerData.cs</code> 放入 <code className="font-mono-tabular text-slate-200">Assets/Scripts/</code>。
                </div>
                <div>
                  2. 将 <code className="font-mono-tabular text-teal-300">tiles/</code>、<code className="font-mono-tabular text-teal-300">props/</code> 与 <code className="font-mono-tabular text-teal-300">map_layout.json</code> 放入 <code className="font-mono-tabular text-slate-200">Assets/Maps/YourMap/</code>。
                </div>
                <div>
                  3. 在 Unity 顶部点击 <code className="font-mono-tabular text-amber-300">Tools → 尘劫 2D 等距地图 → 增量导入 map_layout.json</code>：自动按 UUID 保留已挂脚本、关闭 MipMap、为碰撞层分配 Obstacle Layer、设置独立物件 Bottom Pivot，并一键更新 SpriteAtlas。
                </div>
              </div>

              <pre className="p-4 rounded-lg bg-[#0F1522] border border-slate-800 text-[12px] font-mono-tabular text-slate-300 overflow-x-auto leading-relaxed">
                <code>{UNITY_IMPORTER_CSHARP}</code>
              </pre>
            </div>
          ) : activeTab === 'marker' ? (
            <pre className="p-4 rounded-lg bg-[#0F1522] border border-slate-800 text-[12px] font-mono-tabular text-slate-300 overflow-x-auto leading-relaxed">
              <code>{MAP_MARKER_DATA_CSHARP}</code>
            </pre>
          ) : (
            <pre className="p-4 rounded-lg bg-[#0F1522] border border-slate-800 text-[12px] font-mono-tabular text-slate-300 overflow-x-auto leading-relaxed">
              <code>{formattedJson}</code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
