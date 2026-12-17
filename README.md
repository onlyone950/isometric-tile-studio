# Isometric 2D Map Outpainting & Unity Stitching Studio

一款面向 2D 等距 / 俯视角游戏地图的开源 **AI 无限扩图、无缝拼接与 Unity 增量导出工坊**，同时支持本地 **ComfyUI（自定义 API 工作流）** 与云端 **Gemini** 双引擎。

## 核心特性

1. **通用 ComfyUI 工作流适配层 (`src/services/workflowAdapter.ts`)**
   - 自动识别常见图像输入（`LoadImage`）、遮罩输入（`LoadImageMask`）、扩边节点（`ImagePadForOutpaint`）、参考图链路（`ReferenceLatent` / `IPAdapter` / `StyleModel` / `Redux`）、正负向提示词节点、随机种子节点、输出节点以及宽高/调度器节点（`EmptyFlux2LatentImage`、`Flux2Scheduler`、`EmptyLatentImage` 等）。
   - 支持**自动识别 + 手动覆盖绑定**，并在界面实时展示工作流能力报告与降级提醒（例如检测到 `ConditioningZeroOut` 或单条件采样器时，显式提示负向词未直接注入）。
   - 尺寸同步支持三种模式：**自动同步（跳过连线节点）**、**强制覆盖写入**、**完全交由工作流内部控制**。

2. **显存预算档位与多模式裁切对齐 (`src/utils/tileGeometry.ts`)**
   - 内置 4 套显存预算档位（8GB 保守 / 12GB 标准 / 24GB 高画质 / 源图原尺寸）及自定义最大推理边长。
   - 支持 **8 / 16 / 32 / 64 px** 像素步长对齐（满足 SDXL 8px、FLUX/SD3 16px、部分自定义节点 32/64px 对齐要求）。
   - 修复了 Outpaint 裁切窗口比例偏移、镜像模糊暗边渗色，以及宽幅/细长分块回填比例失真问题。

3. **重叠区羽化与 OKLab 色彩/明度校正 (`src/utils/colorHarmonizer.ts`)**
   - 中心主图与已生成邻居始终锁定不被覆盖，新分块按径向顺序叠加。
   - 支持平滑 `Smoothstep` / 线性羽化曲线与内侧重叠像素保护比例，画布预览与导出大图严格一致。
   - 内置基于 **OKLab 色彩空间** 的重叠带明度/色温统计匹配，可开关、可调明度与色偏强度，并支持对已生成分块无损重算校正。

4. **多画风预设与全局风格锚点 (`src/config/stylePresets.ts`)**
   - 内置 4 套开箱即用的画风预设：国风修仙 2.5D、通用手绘奇幻 2D、像素风俯视 RPG、写实鸟瞰地形；支持保存、删除与 JSON 导入/导出。
   - 支持灵活配置风格参考图来源：**锁定中心主图**（推荐，防多圈漂移）、**最近邻接分块**、**自定义上传锚点图** 或 **关闭**。

5. **工程存档兼容与一键诊断 (`src/utils/projectMigration.ts`)**
   - 向下兼容 `v2.0.0 (chenjie_isometric_project)` 与 `v3.0.0 (iso_map_studio_project)` 工程存档，支持损坏分块容错加载。
   - 每次生成记录完整执行诊断（耗时、推理尺寸、对齐步长、负向词状态、色彩校正偏移量与警告），支持一键复制排查问题。

---

## 本地快速启动

```bash
# 1. 安装依赖
npm install

# 2. 复制环境变量配置（按需修改）
cp .env.example .env

# 3. 启动本地开发服务（默认端口 3000）
npm run dev
```

打开浏览器访问 `http://localhost:3000`。

### 连接本地 ComfyUI

1. 正常启动本地 ComfyUI（默认 `http://127.0.0.1:8188`），无需额外配置 CORS。本应用在本机运行时自动通过 `/api/comfy-proxy` 直连 ComfyUI。
2. 若 ComfyUI 部署在局域网 GPU 服务器（例如 `http://192.168.1.50:8188`），可在 `.env` 中设置：
   ```env
   COMFYUI_ALLOW_LAN_PROXY="true"
   VITE_COMFYUI_ALLOW_LAN_PROXY="true"
   ```
3. 在 ComfyUI 中开启 **Dev Mode**，点击 **Save (API Format)** 导出 JSON，粘贴或导入至右侧「引擎配置 → 工作流 JSON」即可。

### 内置示例 API 工作流

项目在 `public/workflows/` 目录提供了 3 份标准 ComfyUI API 格式工作流模板供参考：
- `public/workflows/sdxl-inpaint.api.json` — 标准 SDXL 遮罩重绘工作流
- `public/workflows/sdxl-outpaint-pad.api.json` — 基于 `ImagePadForOutpaint` 的扩边工作流
- `public/workflows/flux-reference-outpaint.api.json` — FLUX.2 / Klein 双参考图（`ReferenceLatent` + `EmptyFlux2LatentImage` + `Flux2Scheduler` + `ConditioningZeroOut`）工作流
