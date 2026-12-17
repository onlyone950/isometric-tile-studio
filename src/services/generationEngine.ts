import {
  AlignmentStep,
  ComfyConnectionStatus,
  ComfyPadContextPayload,
  ComfyUIConfig,
  DEFAULT_INFERENCE_SIZE_CONFIG,
  GenerationPayload,
  GenerationResult,
  LocalInpaintPayload,
  TileExecutionDiagnostics,
} from '../types/map';
import {
  buildComfyRequestTarget,
  DEFAULT_COMFYUI_BASE_URL,
  getCurrentPageOrigin,
  isRunningOnLocalhost,
  validateComfyBaseUrl,
} from '../config/comfyui';
import { sanitizePromptText } from '../utils/promptBuilder';
import { cropOutpaintResultToTile } from '../utils/tileGeometry';
import {
  analyzeComfyWorkflow,
  applyDimensionSyncToWorkflow,
  detectComfyWorkflowHasPadNode,
  detectComfyWorkflowNodeIds,
  findComfyPadOutpaintNodes,
  parseAndSanitizeComfyWorkflow,
  patchPromptNodeInputs,
} from './workflowAdapter';
import type { DetectedComfyNodeIds } from './workflowAdapter';

export { analyzeComfyWorkflow, detectComfyWorkflowHasPadNode, detectComfyWorkflowNodeIds };
export type { DetectedComfyNodeIds };

export const DEFAULT_POSITIVE_PROMPT =
  '2D isometric game map tile, strict 2:1 axonometric perspective, ancient Chinese xianxia outer sect courtyard, weathered stone flagstones, slate-tiled pavilion eaves, ancient pine trees, misty mountain ridge, painterly Chinese ink and hand-painted concept art aesthetic, seamless edge continuation, soft diffused daylight';

export const DEFAULT_NEGATIVE_PROMPT =
  'characters, humans, UI, text, watermark, frame, border, perspective distortion, top-down 90 degree flat map, 3D plastic render, blurry seam, sudden color shift';

export const DEFAULT_COMFYUI_WORKFLOW_OBJECT = {
  '3': {
    class_type: 'KSampler',
    inputs: {
      cfg: 7,
      denoise: 0.92,
      latent_image: ['12', 0],
      model: ['4', 0],
      negative: ['7', 0],
      positive: ['6', 0],
      sampler_name: 'dpmpp_2m_sde',
      scheduler: 'karras',
      seed: 102488,
      steps: 28,
    },
  },
  '4': {
    class_type: 'CheckpointLoaderSimple',
    inputs: {
      ckpt_name: 'dreamshaperXL_v21TurboDPMSDE.safetensors',
    },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: {
      clip: ['4', 1],
      text: DEFAULT_POSITIVE_PROMPT,
    },
  },
  '7': {
    class_type: 'CLIPTextEncode',
    inputs: {
      clip: ['4', 1],
      text: DEFAULT_NEGATIVE_PROMPT,
    },
  },
  '8': {
    class_type: 'VAEDecode',
    inputs: {
      samples: ['3', 0],
      vae: ['4', 2],
    },
  },
  '9': {
    class_type: 'SaveImage',
    inputs: {
      filename_prefix: 'iso_map_tile',
      images: ['8', 0],
    },
  },
  '10': {
    class_type: 'LoadImage',
    inputs: {
      image: 'reference_overlap.png',
    },
  },
  '11': {
    class_type: 'LoadImageMask',
    inputs: {
      channel: 'red',
      image: 'outpaint_mask.png',
    },
  },
  '12': {
    class_type: 'VAEEncodeForInpaint',
    inputs: {
      grow_mask_by: 12,
      mask: ['11', 0],
      pixels: ['10', 0],
      vae: ['4', 2],
    },
  },
};

export const DEFAULT_COMFYUI_CONFIG: ComfyUIConfig = {
  baseUrl: DEFAULT_COMFYUI_BASE_URL,
  workflowJson: JSON.stringify(DEFAULT_COMFYUI_WORKFLOW_OBJECT, null, 2),
  imageNodeId: '10',
  maskNodeId: '11',
  styleImageNodeId: '',
  positivePromptNodeId: '6',
  negativePromptNodeId: '7',
  outputNodeId: '9',
  seedNodeId: '3',
  dimensionNodeIds: '',
  dimensionControlMode: 'auto',
  sliceTo1024: true,
  inferenceSize: { ...DEFAULT_INFERENCE_SIZE_CONFIG },
  useLocalProxy: true,
};

// Workflow parsing, capability detection, and dimension syncing live in ./workflowAdapter.ts

export function createAbortError(message = '任务已取消'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes fetch with an isolated per-request AbortController linked to both
 * the parent task signal and a clean timeout, guaranteeing timer & listener cleanup.
 */
async function fetchWithLinkedAbort(
  url: string,
  init: RequestInit,
  parentSignal?: AbortSignal,
  timeoutMs = 20_000
): Promise<Response> {
  throwIfAborted(parentSignal);

  const localController = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    localController.abort();
  };
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = window.setTimeout(() => {
    timedOut = true;
    localController.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: localController.signal,
    });
  } catch (err) {
    if (parentSignal?.aborted) {
      throw createAbortError();
    }
    if (timedOut) {
      const timeoutErr = new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）：${url}`);
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function formatComfyHttpError(status: number, actionLabel: string, endpointUrl: string): string {
  if (status === 502 || status === 503 || status === 504) {
    return `${actionLabel}失败（HTTP ${status}）。请确认本机 ComfyUI 已启动并监听 ${endpointUrl}。`;
  }
  if (status === 403) {
    return `${actionLabel}被拒绝（HTTP 403，目标：${endpointUrl}）。请确认本地服务端口与权限配置正确。`;
  }
  return `${actionLabel}失败（HTTP ${status}，目标：${endpointUrl}）。`;
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('无法将图像转换为 Data URL'));
      }
    };
    reader.onerror = () => reject(new Error('读取返回图像失败'));
    reader.readAsDataURL(blob);
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('参考图 Data URL 格式无效');
  }
  return { mimeType: match[1], base64: match[2] };
}

function loadDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解析遮罩或参考图像'));
    img.src = dataUrl;
  });
}

/**
 * Converts a grayscale/RGB mask (white = repaint/1.0, black = preserve/0.0)
 * into a ComfyUI-compatible alpha-channel PNG where alpha=0 means mask=1.0 (repaint)
 * and alpha=255 means mask=0.0 (preserve).
 */
async function convertMaskToAlphaPng(maskDataUrl: string): Promise<string> {
  const maskImg = await loadDataUrlImage(maskDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = maskImg.naturalWidth;
  canvas.height = maskImg.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return maskDataUrl;
  ctx.drawImage(maskImg, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    // ComfyUI alpha mask formula: mask = 1.0 - alpha/255
    data[i + 3] = 255 - r;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Bakes a grayscale mask into a reference image's alpha channel for single-LoadImage
 * workflows where LoadImage outputs both IMAGE and MASK (alpha=0 => repaint, alpha=255 => preserve).
 */
async function bakeAlphaMaskIntoReference(
  referenceDataUrl: string,
  maskDataUrl: string
): Promise<string> {
  const [refImg, maskImg] = await Promise.all([
    loadDataUrlImage(referenceDataUrl),
    loadDataUrlImage(maskDataUrl),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = refImg.naturalWidth;
  canvas.height = refImg.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return referenceDataUrl;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = canvas.width;
  maskCanvas.height = canvas.height;
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) return referenceDataUrl;

  ctx.drawImage(refImg, 0, 0);
  maskCtx.drawImage(maskImg, 0, 0, canvas.width, canvas.height);

  const refData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const maskData = maskCtx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < refData.data.length; i += 4) {
    refData.data[i + 3] = 255 - maskData.data[i];
  }
  ctx.putImageData(refData, 0, 0);
  return canvas.toDataURL('image/png');
}

// Prompt patching delegated to ./workflowAdapter.ts

interface ComfyOutputImageItem {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface ResolvedComfyOutputImage {
  filename: string;
  subfolder: string;
  type: string;
  resolvedNodeId: string;
  usedFallback: boolean;
}

function getImagesFromNodeOutput(nodeOut: unknown): ComfyOutputImageItem[] {
  if (!nodeOut || typeof nodeOut !== 'object') return [];
  const obj = nodeOut as Record<string, unknown>;
  const isImageItem = (item: unknown): item is ComfyOutputImageItem =>
    Boolean(
      item &&
        typeof item === 'object' &&
        typeof (item as { filename?: unknown }).filename === 'string' &&
        (item as { filename: string }).filename.length > 0
    );

  if (Array.isArray(obj.images)) {
    const valid = obj.images.filter(isImageItem);
    if (valid.length > 0) return valid;
  }

  const uiObj = obj.ui && typeof obj.ui === 'object' ? (obj.ui as Record<string, unknown>) : null;
  if (uiObj && Array.isArray(uiObj.images)) {
    const valid = uiObj.images.filter(isImageItem);
    if (valid.length > 0) return valid;
  }

  // Fallback for custom save/preview nodes that store output image records under another array key
  for (const val of Object.values(obj)) {
    if (Array.isArray(val)) {
      const valid = val.filter(isImageItem);
      if (valid.length > 0) return valid;
    }
  }
  if (uiObj) {
    for (const val of Object.values(uiObj)) {
      if (Array.isArray(val)) {
        const valid = val.filter(isImageItem);
        if (valid.length > 0) return valid;
      }
    }
  }
  return [];
}

/**
 * Resolves the output image from ComfyUI /history/{prompt_id} outputs:
 * 1) Prefers the user-configured outputNodeId (e.g. SaveImage)
 * 2) Falls back to scanning all output nodes, preferring type="output" before type="temp" (PreviewImage)
 */
function extractComfyOutputImage(
  outputs: Record<string, unknown> | undefined,
  preferredNodeId: string
): ResolvedComfyOutputImage | null {
  if (!outputs || typeof outputs !== 'object') return null;

  const pickBest = (items: ComfyOutputImageItem[]): ComfyOutputImageItem | null => {
    if (items.length === 0) return null;
    const saved = items.filter((i) => (i.type || 'output') === 'output');
    const pool = saved.length > 0 ? saved : items;
    const nonMask = pool.filter((i) => !/mask/i.test(i.filename));
    const finalPool = nonMask.length > 0 ? nonMask : pool;
    return finalPool[finalPool.length - 1];
  };

  if (preferredNodeId && preferredNodeId in outputs) {
    const preferredItems = getImagesFromNodeOutput(outputs[preferredNodeId]);
    const best = pickBest(preferredItems);
    if (best) {
      return {
        filename: best.filename,
        subfolder: best.subfolder || '',
        type: best.type || 'output',
        resolvedNodeId: preferredNodeId,
        usedFallback: false,
      };
    }
  }

  // Fallback: scan all nodes and pick the LAST final saved output (SaveImage) over intermediate previews/masks
  const savedCandidates: ResolvedComfyOutputImage[] = [];
  const tempCandidates: ResolvedComfyOutputImage[] = [];

  for (const [nodeId, nodeOut] of Object.entries(outputs)) {
    const items = getImagesFromNodeOutput(nodeOut);
    if (items.length === 0) continue;
    const best = pickBest(items);
    if (!best) continue;
    const resolved: ResolvedComfyOutputImage = {
      filename: best.filename,
      subfolder: best.subfolder || '',
      type: best.type || 'output',
      resolvedNodeId: nodeId,
      usedFallback: true,
    };
    if ((best.type || 'output') === 'output') {
      savedCandidates.push(resolved);
    } else {
      tempCandidates.push(resolved);
    }
  }

  const chooseFinal = (list: ResolvedComfyOutputImage[]): ResolvedComfyOutputImage | null => {
    if (list.length === 0) return null;
    const nonMask = list.filter((c) => !/mask/i.test(c.filename));
    const pool = nonMask.length > 0 ? nonMask : list;
    return pool[pool.length - 1];
  };

  return chooseFinal(savedCandidates) || chooseFinal(tempCandidates);
}

function extractComfyErrorDetail(record: {
  status?: { status_str?: string; messages?: unknown[] };
}): string {
  const messages = record.status?.messages;
  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (Array.isArray(msg) && msg[0] === 'execution_error' && msg[1] && typeof msg[1] === 'object') {
        const detail = msg[1] as {
          node_id?: string | number;
          node_type?: string;
          exception_message?: string;
        };
        const nodeLabel = detail.node_type
          ? `节点 ${detail.node_type}${detail.node_id ? ` (#${detail.node_id})` : ''}`
          : '';
        const exc = detail.exception_message ? detail.exception_message.trim() : '';
        if (nodeLabel || exc) {
          return `ComfyUI 执行出错（${[nodeLabel, exc].filter(Boolean).join('：')}）`;
        }
      }
    }
  }
  return 'ComfyUI 执行出错，请在 ComfyUI 终端窗口查看详细报错日志。';
}

export async function testComfyUIConnection(
  rawBaseUrl: string,
  signal?: AbortSignal
): Promise<ComfyConnectionStatus> {
  const validation = validateComfyBaseUrl(rawBaseUrl);
  const checkedAt = Date.now();
  if (!validation.valid) {
    return {
      state: 'error',
      ok: false,
      message: validation.error || 'ComfyUI 地址无效。',
      checkedUrl: validation.normalized,
      checkedAt,
    };
  }

  const baseUrl = validation.normalized;
  const startedAt = performance.now();

  // Primary probe: /system_stats (fast & exposes GPU device name), fallback: /object_info
  const probeEndpoints: Array<'/system_stats' | '/object_info'> = [
    '/system_stats',
    '/object_info',
  ];

  let lastStatus: number | null = null;
  let lastUrl = '';

  for (const ep of probeEndpoints) {
    const reqTarget = buildComfyRequestTarget(baseUrl, ep);
    lastUrl = reqTarget.displayUrl;

    try {
      const res = await fetchWithLinkedAbort(
        reqTarget.url,
        {
          method: 'GET',
          headers: reqTarget.headers,
          cache: 'no-store',
        },
        signal,
        5000
      );

      if (res.ok) {
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        const data = await res.json().catch(() => null);
        const gpuName =
          ep === '/system_stats'
            ? data?.devices?.[0]?.name || '已连接 ComfyUI'
            : 'ComfyUI 节点接口可用';
        const routeNote = reqTarget.viaLocalProxy ? '本地直连代理' : '浏览器直连';

        return {
          state: 'connected',
          ok: true,
          message: `连接成功：${gpuName}（${latencyMs}ms · ${routeNote} · ${ep}）`,
          checkedUrl: baseUrl,
          endpointUsed: ep,
          gpuName,
          latencyMs,
          checkedAt: Date.now(),
        };
      }

      lastStatus = res.status;
      const errBody = await res.json().catch(() => null);
      if (reqTarget.viaLocalProxy && errBody?.error) {
        return {
          state: 'error',
          ok: false,
          message: String(errBody.error),
          checkedUrl: baseUrl,
          endpointUsed: ep,
          checkedAt: Date.now(),
        };
      }

      // Only fall back to /object_info on 404/405; surface 502/403 immediately
      if (res.status !== 404 && res.status !== 405) {
        return {
          state: 'error',
          ok: false,
          message: formatComfyHttpError(res.status, '连接检测', reqTarget.displayUrl),
          checkedUrl: baseUrl,
          endpointUsed: ep,
          checkedAt: Date.now(),
        };
      }
    } catch (err: unknown) {
      if (isAbortError(err, signal)) {
        return {
          state: 'idle',
          ok: false,
          message: '连接检测已取消。',
          checkedUrl: baseUrl,
          checkedAt: Date.now(),
        };
      }
      if (err instanceof Error && err.name === 'TimeoutError') {
        return {
          state: 'error',
          ok: false,
          message: `连接超时（5s，目标：${reqTarget.displayUrl}）。请确认本地 ComfyUI 已启动且端口无误。`,
          checkedUrl: baseUrl,
          endpointUsed: ep,
          checkedAt: Date.now(),
        };
      }

      const pageOrigin = getCurrentPageOrigin();
      const hint = !isRunningOnLocalhost()
        ? `当前浏览器打开的是云端地址（${pageOrigin}），网页不在你的电脑上，无法直接访问本机 ${reqTarget.displayUrl}。请下载代码并在本机启动后，打开 http://localhost:3000 即可自动强制直连。`
        : `无法连接到 ${reqTarget.displayUrl}。请确认本地 ComfyUI 已启动，且端口号与设置一致。`;

      return {
        state: 'error',
        ok: false,
        message: hint,
        checkedUrl: baseUrl,
        endpointUsed: ep,
        checkedAt: Date.now(),
      };
    }
  }

  return {
    state: 'error',
    ok: false,
    message: lastStatus
      ? formatComfyHttpError(lastStatus, '连接检测', lastUrl)
      : `无法验证 ComfyUI 接口（${baseUrl}）。`,
    checkedUrl: baseUrl,
    checkedAt: Date.now(),
  };
}

/**
 * Best-effort server-side cleanup when a user cancels an active ComfyUI task.
 * Removes the pending prompt from ComfyUI's queue and interrupts active execution
 * so subsequent re-runs do not stall behind stale GPU jobs.
 */
export async function cancelComfyUIPrompt(
  baseUrl: string,
  promptId?: string
): Promise<void> {
  const validation = validateComfyBaseUrl(baseUrl);
  if (!validation.valid) return;
  const normalized = validation.normalized;

  const requests: Promise<unknown>[] = [];

  if (promptId) {
    const queueTarget = buildComfyRequestTarget(normalized, '/queue');
    requests.push(
      fetchWithLinkedAbort(
        queueTarget.url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...queueTarget.headers },
          body: JSON.stringify({ delete: [promptId] }),
        },
        undefined,
        3000
      ).catch(() => undefined)
    );
  }

  const interruptTarget = buildComfyRequestTarget(normalized, '/interrupt');
  requests.push(
    fetchWithLinkedAbort(
      interruptTarget.url,
      {
        method: 'POST',
        headers: interruptTarget.headers,
      },
      undefined,
      3000
    ).catch(() => undefined)
  );

  await Promise.allSettled(requests);
}

async function uploadImageToComfyUI(
  baseUrl: string,
  dataUrl: string,
  filename: string,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);
  const uploadTarget = buildComfyRequestTarget(baseUrl, '/upload/image');
  const blob = await dataUrlToBlob(dataUrl);
  throwIfAborted(signal);

  const formData = new FormData();
  formData.append('image', blob, filename);
  formData.append('overwrite', 'true');

  let res: Response;
  try {
    res = await fetchWithLinkedAbort(
      uploadTarget.url,
      {
        method: 'POST',
        headers: uploadTarget.headers,
        body: formData,
      },
      signal,
      30_000
    );
  } catch (err) {
    if (isAbortError(err, signal)) {
      throw createAbortError();
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new Error(`上传参考图超时（30s）：${uploadTarget.displayUrl}`);
    }
    const pageOrigin = getCurrentPageOrigin();
    throw new Error(
      !isRunningOnLocalhost()
        ? `当前浏览器打开的是云端地址（${pageOrigin}），无法上传参考图至本机 ${uploadTarget.displayUrl}。请下载代码并在本机运行后，打开 http://localhost:3000 即可自动强制直连。`
        : `无法上传参考图至 ${uploadTarget.displayUrl}，请确认本机 ComfyUI 已启动。`
    );
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    if (uploadTarget.viaLocalProxy && errBody?.error) {
      throw new Error(String(errBody.error));
    }
    throw new Error(formatComfyHttpError(res.status, '上传图像至 ComfyUI', uploadTarget.displayUrl));
  }

  const json = await res.json();
  return json.subfolder ? `${json.subfolder}/${json.name}` : json.name;
}

const uploadedStyleImageCache = new Map<string, string>();
const MAX_STYLE_CACHE_ENTRIES = 16;

function hashDataUrlFast(dataUrl: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const len = dataUrl.length;
  for (let i = 0; i < len; i++) {
    const c = dataUrl.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${len.toString(36)}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

async function executeComfyUIJob(params: {
  comfyConfig: ComfyUIConfig;
  referenceDataUrl: string;
  maskDataUrl: string;
  comfyPadContext?: ComfyPadContextPayload;
  centerStyleReferenceDataUrl?: string;
  inferWidth?: number;
  inferHeight?: number;
  targetWidth?: number;
  targetHeight?: number;
  alignmentStep?: AlignmentStep;
  outpaintDirections?: Array<'left' | 'right' | 'up' | 'down'>;
  positivePrompt: string;
  negativePrompt: string;
  fileTag: string;
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (stageText: string) => void;
  onPromptSubmitted?: (promptId: string) => void;
}): Promise<GenerationResult> {
  const {
    comfyConfig,
    referenceDataUrl,
    maskDataUrl,
    comfyPadContext,
    centerStyleReferenceDataUrl,
    inferWidth,
    inferHeight,
    targetWidth,
    targetHeight,
    alignmentStep = 8,
    positivePrompt,
    negativePrompt,
    fileTag,
    taskId,
    signal,
    onProgress,
    onPromptSubmitted,
  } = params;

  throwIfAborted(signal);
  const urlCheck = validateComfyBaseUrl(comfyConfig.baseUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || '请填写有效的 ComfyUI 服务地址。');
  }
  const baseUrl = urlCheck.normalized;

  const { workflow } = parseAndSanitizeComfyWorkflow(comfyConfig.workflowJson);
  const { report: capabilityReport } = analyzeComfyWorkflow(comfyConfig.workflowJson, comfyConfig);

  const imgNodeId = comfyConfig.imageNodeId.trim() || capabilityReport.matchedFields.image.nodeId || '';
  if (!imgNodeId || !workflow[imgNodeId]?.inputs) {
    throw new Error(`工作流中未找到图像输入节点 ID "${imgNodeId}"，请在右侧面板核对节点 ID。`);
  }

  const maskNodeId = comfyConfig.maskNodeId.trim();
  const styleNodeId =
    (comfyConfig.styleImageNodeId || '').trim() ||
    capabilityReport.matchedFields.styleImage.nodeId ||
    '';
  const padEntries = findComfyPadOutpaintNodes(workflow);
  const usePadOutpaintMode = Boolean(padEntries.length > 0 && comfyPadContext);
  const singleLoadImageWithAlphaMask = Boolean(
    !usePadOutpaintMode && maskNodeId && maskNodeId === imgNodeId
  );

  const injectedNodes: string[] = [];
  const runtimeWarnings: string[] = [...capabilityReport.warnings];

  // Configure Outpaint Pad nodes accurately:
  // - In Outpaint Pad Mode: pass exact directional pad pixels matching the clean adjacent tile context slice.
  // - In Multi-Edge / Mask-Inpaint fallback: zero out pad directions so the workflow never double-pads.
  if (padEntries.length > 0) {
    for (const { id: padId, node } of padEntries) {
      const inputs = node.inputs!;
      const pL = usePadOutpaintMode ? comfyPadContext!.padLeft : 0;
      const pR = usePadOutpaintMode ? comfyPadContext!.padRight : 0;
      const pT = usePadOutpaintMode ? comfyPadContext!.padTop : 0;
      const pB = usePadOutpaintMode ? comfyPadContext!.padBottom : 0;

      if ('left' in inputs && 'right' in inputs && 'top' in inputs && 'bottom' in inputs) {
        inputs.left = pL;
        inputs.right = pR;
        inputs.top = pT;
        inputs.bottom = pB;
        injectedNodes.push(`#${padId}(pad ${pL}/${pT}/${pR}/${pB})`);
      } else if (
        'pad_left' in inputs &&
        'pad_right' in inputs &&
        'pad_top' in inputs &&
        'pad_bottom' in inputs
      ) {
        inputs.pad_left = pL;
        inputs.pad_right = pR;
        inputs.pad_top = pT;
        inputs.pad_bottom = pB;
        injectedNodes.push(`#${padId}(pad ${pL}/${pT}/${pR}/${pB})`);
      }
    }
  }

  // Sync EmptyFlux2LatentImage / Flux2Scheduler / EmptyLatentImage dimensions (respects upstream links)
  const expectedGenW = usePadOutpaintMode
    ? comfyPadContext!.totalWidth
    : inferWidth || targetWidth || 1024;
  const expectedGenH = usePadOutpaintMode
    ? comfyPadContext!.totalHeight
    : inferHeight || targetHeight || 1024;

  const dimSync = applyDimensionSyncToWorkflow(workflow, expectedGenW, expectedGenH, {
    dimensionControlMode: comfyConfig.dimensionControlMode || 'auto',
    manualDimensionNodeIds: comfyConfig.dimensionNodeIds,
  });
  for (const s of dimSync.syncedNodes) injectedNodes.push(s);

  const timestamp = Date.now();
  const uniqueTag = taskId ? taskId.slice(0, 8) : String(timestamp);

  let modeLabel = '遮罩重绘模式';
  let uploadWidth = inferWidth || targetWidth || 1024;
  let uploadHeight = inferHeight || targetHeight || 1024;

  if (usePadOutpaintMode) {
    modeLabel = '扩边直传模式';
    uploadWidth = comfyPadContext!.sourceWidth;
    uploadHeight = comfyPadContext!.sourceHeight;
    onProgress?.('上传主图相邻边缘上下文至 ComfyUI（扩边直传模式）...');
    const padSrcFilename = await uploadImageToComfyUI(
      baseUrl,
      comfyPadContext!.sourceDataUrl,
      `iso_ctx_${fileTag}_${uniqueTag}_${timestamp}.png`,
      signal
    );
    workflow[imgNodeId].inputs!.image = padSrcFilename;
    injectedNodes.push(`#${imgNodeId}(ctx:${padSrcFilename})`);
  } else {
    if (!maskNodeId && capabilityReport.hasReferenceLatentNode) {
      modeLabel = 'ReferenceLatent 参考扩图';
    } else if (!maskNodeId) {
      modeLabel = '单图参考降级模式';
    }
    onProgress?.('上传无缝色调参考图至 ComfyUI...');
    const finalRefDataUrl = singleLoadImageWithAlphaMask
      ? await bakeAlphaMaskIntoReference(referenceDataUrl, maskDataUrl)
      : referenceDataUrl;

    const refFilename = await uploadImageToComfyUI(
      baseUrl,
      finalRefDataUrl,
      `iso_ref_${fileTag}_${uniqueTag}_${timestamp}.png`,
      signal
    );
    workflow[imgNodeId].inputs!.image = refFilename;
    injectedNodes.push(`#${imgNodeId}(ref:${refFilename})`);

    if (maskNodeId && !singleLoadImageWithAlphaMask && workflow[maskNodeId]?.inputs) {
      onProgress?.('上传扩图/修补遮罩至 ComfyUI...');
      const maskNodeInputs = workflow[maskNodeId].inputs!;
      const usesAlphaChannel =
        maskNodeInputs.channel === 'alpha' || workflow[maskNodeId].class_type === 'LoadImage';
      const finalMaskDataUrl = usesAlphaChannel
        ? await convertMaskToAlphaPng(maskDataUrl)
        : maskDataUrl;
      const maskFilename = await uploadImageToComfyUI(
        baseUrl,
        finalMaskDataUrl,
        `iso_mask_${fileTag}_${uniqueTag}_${timestamp}.png`,
        signal
      );
      maskNodeInputs.image = maskFilename;
      injectedNodes.push(`#${maskNodeId}(mask:${maskFilename})`);
    }
  }

  // Optional Style Reference upload (center tile / nearest neighbor / custom anchor) with filename cache
  let styleCacheKey: string | null = null;
  let styleCacheHash: string | null = null;
  let usedCachedStyleUpload = false;
  if (
    styleNodeId &&
    styleNodeId !== imgNodeId &&
    centerStyleReferenceDataUrl &&
    workflow[styleNodeId]?.inputs
  ) {
    styleCacheHash = hashDataUrlFast(centerStyleReferenceDataUrl);
    styleCacheKey = `${baseUrl}::${styleCacheHash}`;
    const cachedStyleFilename = uploadedStyleImageCache.get(styleCacheKey);
    if (cachedStyleFilename) {
      usedCachedStyleUpload = true;
      workflow[styleNodeId].inputs!.image = cachedStyleFilename;
      injectedNodes.push(`#${styleNodeId}(style:cached:${cachedStyleFilename})`);
    } else {
      onProgress?.('上传风格锚点图至 ComfyUI...');
      const styleFilename = await uploadImageToComfyUI(
        baseUrl,
        centerStyleReferenceDataUrl,
        `iso_style_anchor_${styleCacheHash}.png`,
        signal
      );
      if (uploadedStyleImageCache.size >= MAX_STYLE_CACHE_ENTRIES) {
        const oldestKey = uploadedStyleImageCache.keys().next().value;
        if (oldestKey) uploadedStyleImageCache.delete(oldestKey);
      }
      uploadedStyleImageCache.set(styleCacheKey, styleFilename);
      workflow[styleNodeId].inputs!.image = styleFilename;
      injectedNodes.push(`#${styleNodeId}(style:${styleFilename})`);
    }
  }

  const cleanPositivePrompt = sanitizePromptText(positivePrompt);
  const cleanNegativePrompt = sanitizePromptText(negativePrompt);

  const posId =
    comfyConfig.positivePromptNodeId.trim() ||
    capabilityReport.matchedFields.positivePrompt.nodeId ||
    '';
  if (posId) {
    if (!workflow[posId]?.inputs) {
      throw new Error(`工作流中未找到正向提示词节点 ID "${posId}"，请在右侧“节点 ID 映射”中核对。`);
    }
    patchPromptNodeInputs(workflow[posId].inputs!, cleanPositivePrompt);
    injectedNodes.push(`#${posId}(+prompt)`);
  }

  // Gracefully downgrade negative prompt injection when workflow has no native negative text node
  const negId = comfyConfig.negativePromptNodeId.trim();
  if (negId && workflow[negId]?.inputs) {
    patchPromptNodeInputs(workflow[negId].inputs!, cleanNegativePrompt);
    injectedNodes.push(`#${negId}(-prompt)`);
  } else if (negId && !workflow[negId]) {
    if (capabilityReport.negativePromptSupport === 'native_text') {
      throw new Error(`工作流中未找到负向提示词节点 ID "${negId}"，请在右侧“节点 ID 映射”中核对或留空。`);
    } else {
      runtimeWarnings.push(`已自动跳过无效负向节点 #${negId}（当前工作流无独立负向文本节点）。`);
    }
  }

  const seedId = comfyConfig.seedNodeId.trim() || capabilityReport.matchedFields.seed.nodeId || '';
  if (seedId && workflow[seedId]?.inputs) {
    const randomSeed = Math.floor(Math.random() * 2147483647);
    if ('seed' in workflow[seedId].inputs!) {
      workflow[seedId].inputs!.seed = randomSeed;
      injectedNodes.push(`#${seedId}(seed:${randomSeed})`);
    } else if ('noise_seed' in workflow[seedId].inputs!) {
      workflow[seedId].inputs!.noise_seed = randomSeed;
      injectedNodes.push(`#${seedId}(noise_seed:${randomSeed})`);
    }
  }

  const baseDiagnostics: TileExecutionDiagnostics = {
    timestamp: Date.now(),
    engine: 'comfyui',
    modeLabel,
    uploadWidth,
    uploadHeight,
    targetWidth: targetWidth || uploadWidth,
    targetHeight: targetHeight || uploadHeight,
    alignmentStep,
    injectedNodes,
    warnings: Array.from(new Set(runtimeWarnings)),
  };

  throwIfAborted(signal);
  onProgress?.('提交 ComfyUI 生图队列...');
  const clientId = `iso_map_${uniqueTag}_${timestamp}`;
  const promptTarget = buildComfyRequestTarget(baseUrl, '/prompt');

  const submitComfyPrompt = async () => {
    try {
      const res = await fetchWithLinkedAbort(
        promptTarget.url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...promptTarget.headers },
          body: JSON.stringify({ prompt: workflow, client_id: clientId }),
        },
        signal,
        20_000
      );
      const json = await res.json().catch(() => ({}));
      return { res, json };
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw createAbortError();
      }
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new Error(`提交 /prompt 请求超时（20s）：${promptTarget.displayUrl}`);
      }
      throw new Error(
        `提交生图队列失败（${promptTarget.displayUrl}），请确认本机 ComfyUI 正在运行。`
      );
    }
  };

  let { res: promptRes, json: promptJson } = await submitComfyPrompt();

  // If ComfyUI rejected a cached style image (e.g. ComfyUI input/ folder was cleared), re-upload once automatically
  if (
    !promptRes.ok &&
    usedCachedStyleUpload &&
    styleCacheKey &&
    styleCacheHash &&
    styleNodeId &&
    centerStyleReferenceDataUrl &&
    workflow[styleNodeId]?.inputs &&
    promptJson?.node_errors?.[styleNodeId]
  ) {
    uploadedStyleImageCache.delete(styleCacheKey);
    onProgress?.('风格锚点缓存失效，正在重新上传主图至 ComfyUI...');
    const refreshedStyleFilename = await uploadImageToComfyUI(
      baseUrl,
      centerStyleReferenceDataUrl,
      `iso_style_anchor_${styleCacheHash}.png`,
      signal
    );
    uploadedStyleImageCache.set(styleCacheKey, refreshedStyleFilename);
    workflow[styleNodeId].inputs!.image = refreshedStyleFilename;
    injectedNodes.push(`#${styleNodeId}(style:reupload:${refreshedStyleFilename})`);
    ({ res: promptRes, json: promptJson } = await submitComfyPrompt());
  }

  if (!promptRes.ok || !promptJson.prompt_id) {
    if (promptTarget.viaLocalProxy && typeof promptJson?.error === 'string') {
      throw new Error(promptJson.error);
    }
    if (promptRes.status === 502 || promptRes.status === 503 || promptRes.status === 504 || promptRes.status === 403) {
      throw new Error(formatComfyHttpError(promptRes.status, '提交 /prompt 队列', promptTarget.displayUrl));
    }

    const detailParts: string[] = [];
    if (promptJson?.error?.details && typeof promptJson.error.details === 'string') {
      detailParts.push(promptJson.error.details.trim());
    }
    if (promptJson?.node_errors && typeof promptJson.node_errors === 'object') {
      for (const [nodeId, nodeErr] of Object.entries(
        promptJson.node_errors as Record<
          string,
          {
            class_type?: string;
            errors?: Array<{ message?: string; details?: string; extra_info?: { input_name?: string; received_value?: unknown } }>;
          }
        >
      )) {
        const classType = nodeErr?.class_type ? `(${nodeErr.class_type})` : '';
        const errs = Array.isArray(nodeErr?.errors) ? nodeErr.errors : [];
        for (const item of errs) {
          const inputName = item?.extra_info?.input_name ? `${item.extra_info.input_name}: ` : '';
          const msg = item?.details || item?.message || '';
          if (msg) {
            detailParts.push(`节点 #${nodeId}${classType} ${inputName}${msg}`);
          }
        }
      }
    }

    const summary =
      detailParts.length > 0
        ? detailParts.slice(0, 3).join('；')
        : promptJson?.error?.message || '请检查工作流模型名与节点连接';
    throw new Error(`ComfyUI 拒绝了工作流（HTTP ${promptRes.status}）：${summary}`);
  }

  const promptId: string = promptJson.prompt_id;
  const shortPromptTag = promptId.slice(0, 6);
  onPromptSubmitted?.(promptId);

  const outputNodeId = comfyConfig.outputNodeId.trim();
  const maxActiveWaitMs = 20 * 60 * 1000; // Up to 20 min while actively running/queued on local 8GB VRAM GPU
  const maxConsecutiveFailures = 15;
  let consecutiveFailures = 0;
  let completedWithoutImagePolls = 0;
  let missingFromQueueCount = 0;
  let lastQueueState: 'unknown' | 'running' | 'pending' | 'missing' = 'unknown';
  let lastPendingPos = 0;
  let attempt = 0;
  const pollStartAt = Date.now();

  const fetchHistoryRecord = async () => {
    const historyTarget = buildComfyRequestTarget(
      baseUrl,
      `/history/${encodeURIComponent(promptId)}`
    );
    const histRes = await fetchWithLinkedAbort(
      historyTarget.url,
      {
        method: 'GET',
        headers: historyTarget.headers,
        cache: 'no-store',
      },
      signal,
      15_000
    );
    if (!histRes.ok) {
      return { ok: false as const, status: histRes.status, displayUrl: historyTarget.displayUrl, record: null };
    }
    const histJson = await histRes.json().catch(() => null);
    let record = histJson?.[promptId] ?? null;

    // Fallback: if /history/{promptId} returned empty after queue vanished, check full /history once
    if (!record && missingFromQueueCount >= 3) {
      try {
        const allHistTarget = buildComfyRequestTarget(baseUrl, '/history');
        const allRes = await fetchWithLinkedAbort(
          allHistTarget.url,
          { method: 'GET', headers: allHistTarget.headers, cache: 'no-store' },
          signal,
          15_000
        );
        if (allRes.ok) {
          const allJson = await allRes.json().catch(() => null);
          record = allJson?.[promptId] ?? null;
        }
      } catch (fallbackErr) {
        if (isAbortError(fallbackErr, signal)) throw createAbortError();
      }
    }

    return { ok: true as const, status: histRes.status, displayUrl: historyTarget.displayUrl, record };
  };

  while (Date.now() - pollStartAt < maxActiveWaitMs) {
    attempt++;
    const elapsedMs = Date.now() - pollStartAt;
    const elapsedSec = Math.max(1, Math.round(elapsedMs / 1000));
    if (lastQueueState === 'pending') {
      onProgress?.(
        `ComfyUI 队列排队中 [${shortPromptTag}]${lastPendingPos > 0 ? `（第 ${lastPendingPos} 位）` : ''} · ${elapsedSec}s`
      );
    } else if (lastQueueState === 'running') {
      onProgress?.(`ComfyUI 渲染中 [${shortPromptTag}] · ${elapsedSec}s`);
    } else {
      onProgress?.(`ComfyUI 执行中 [${shortPromptTag}] · ${elapsedSec}s`);
    }

    // Adaptive poll interval: 1.5s for first 30s, then 2.5s to keep ComfyUI event loop light
    const pollDelayMs = elapsedMs < 30_000 ? 1500 : 2500;
    await sleepWithSignal(pollDelayMs, signal);

    let histResult: Awaited<ReturnType<typeof fetchHistoryRecord>>;
    try {
      histResult = await fetchHistoryRecord();
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw createAbortError();
      }
      consecutiveFailures++;
      if (consecutiveFailures >= maxConsecutiveFailures) {
        throw new Error(
          `连续 ${maxConsecutiveFailures} 次轮询 ComfyUI 历史记录失败（连接中断或服务卡死）。请检查 ComfyUI 服务状态后重试或使用“手动导入图片回填”。`
        );
      }
      continue;
    }

    if (!histResult.ok) {
      consecutiveFailures++;
      if (consecutiveFailures >= maxConsecutiveFailures) {
        throw new Error(
          formatComfyHttpError(histResult.status, '轮询 ComfyUI 执行结果', histResult.displayUrl)
        );
      }
      continue;
    }

    consecutiveFailures = 0;

    const record = histResult.record;
    if (!record) {
      // Check /queue periodically to confirm whether ComfyUI is still running/queuing this task
      if (attempt === 1 || attempt % 3 === 0) {
        try {
          const queueTarget = buildComfyRequestTarget(baseUrl, '/queue');
          const queueRes = await fetchWithLinkedAbort(
            queueTarget.url,
            { method: 'GET', headers: queueTarget.headers, cache: 'no-store' },
            signal,
            8000
          );
          if (queueRes.ok) {
            const qData = await queueRes.json().catch(() => null);
            const runningArr = Array.isArray(qData?.queue_running) ? qData.queue_running : [];
            const pendingArr = Array.isArray(qData?.queue_pending) ? qData.queue_pending : [];
            const isRunning = runningArr.some(
              (entry: unknown) => Array.isArray(entry) && entry[1] === promptId
            );
            const pendingIdx = pendingArr.findIndex(
              (entry: unknown) => Array.isArray(entry) && entry[1] === promptId
            );
            if (isRunning) {
              lastQueueState = 'running';
              missingFromQueueCount = 0;
            } else if (pendingIdx >= 0) {
              lastQueueState = 'pending';
              lastPendingPos = pendingIdx + 1;
              missingFromQueueCount = 0;
            } else if (elapsedMs > 12_000) {
              lastQueueState = 'missing';
              missingFromQueueCount++;
              // One final check: if missing from both /queue and /history for 6 consecutive checks,
              // the task was interrupted, cleared, or ComfyUI restarted — fail fast instead of hanging.
              if (missingFromQueueCount >= 6) {
                throw new Error(
                  `ComfyUI 队列与历史记录中已找不到任务 [${shortPromptTag}]（可能被手动中断、清空队列或 ComfyUI 已重启）。请检查 ComfyUI 终端日志后重试，或使用“手动导入图片回填”。`
                );
              }
            }
          }
        } catch (qErr) {
          if (isAbortError(qErr, signal)) throw createAbortError();
          if (qErr instanceof Error && qErr.message.includes('已找不到任务')) throw qErr;
        }
      }
      continue;
    }

    if (record.status?.status_str === 'error') {
      throw new Error(extractComfyErrorDetail(record));
    }

    const resolvedImg = extractComfyOutputImage(record.outputs, outputNodeId);
    if (resolvedImg) {
      throwIfAborted(signal);
      onProgress?.(
        resolvedImg.usedFallback
          ? `检测到兜底输出节点 #${resolvedImg.resolvedNodeId}，正在拉取图像...`
          : `正在从节点 #${resolvedImg.resolvedNodeId} 拉取图像并回填...`
      );
      const viewTarget = buildComfyRequestTarget(baseUrl, '/view', {
        filename: resolvedImg.filename,
        subfolder: resolvedImg.subfolder,
        type: resolvedImg.type,
      });
      const viewRes = await fetchWithLinkedAbort(
        viewTarget.url,
        {
          method: 'GET',
          headers: viewTarget.headers,
          cache: 'no-store',
        },
        signal,
        60_000
      );
      if (!viewRes.ok) {
        throw new Error(formatComfyHttpError(viewRes.status, '下载 ComfyUI 生成图', viewTarget.displayUrl));
      }
      const blob = await viewRes.blob();
      if (!blob || blob.size === 0) {
        throw new Error('ComfyUI 返回了空图像文件，请检查输出节点或使用“手动导入图片回填”。');
      }
      let dataUrl = await blobToDataUrl(blob);
      throwIfAborted(signal);
      if (usePadOutpaintMode && comfyPadContext) {
        onProgress?.('按扩边比例精准裁切拼接分块...');
        dataUrl = await cropOutpaintResultToTile(
          dataUrl,
          comfyPadContext.cropNormX,
          comfyPadContext.cropNormY,
          comfyPadContext.cropNormW,
          comfyPadContext.cropNormH
        );
        throwIfAborted(signal);
      }
      return {
        imageDataUrl: dataUrl,
        engine: 'comfyui',
        modelInfo: resolvedImg.usedFallback
          ? `ComfyUI 兜底节点 #${resolvedImg.resolvedNodeId} · ${resolvedImg.filename}`
          : `ComfyUI 节点 #${resolvedImg.resolvedNodeId} · ${resolvedImg.filename}`,
        promptId,
        resolvedOutputNodeId: resolvedImg.resolvedNodeId,
        usedFallbackOutputNode: resolvedImg.usedFallback,
        diagnostics: {
          ...baseDiagnostics,
          promptId,
          resolvedOutputNodeId: resolvedImg.resolvedNodeId,
        },
      };
    }

    const isCompleted =
      record.status?.completed === true || record.status?.status_str === 'success';
    if (isCompleted) {
      completedWithoutImagePolls++;
      if (completedWithoutImagePolls >= 2) {
        throw new Error(
          `ComfyUI 任务 [${shortPromptTag}] 已完成，但输出节点（配置 #${outputNodeId || '未填'} 及全部节点）均未返回 images。请确认工作流包含 SaveImage/PreviewImage 节点，或使用“手动导入图片回填”。`
        );
      }
    }
  }

  throw new Error(
    `轮询 ComfyUI 生成结果超时（已等待 20 分钟，任务 ${shortPromptTag}）。请检查本地 ComfyUI 终端日志、输出节点 ID，或使用“从 ComfyUI 拉取最新出图回填”/“手动导入图片回填”。`
  );
}

/**
 * Fetches the output image of a specific promptId (if completed) or the latest completed
 * ComfyUI history job, allowing one-click backfill into the currently selected tile.
 */
export async function fetchLatestComfyUIOutputImage(
  rawBaseUrl: string,
  preferredNodeId = '',
  preferredPromptId?: string
): Promise<{
  imageDataUrl: string;
  filename: string;
  resolvedNodeId: string;
  promptId: string;
}> {
  const validation = validateComfyBaseUrl(rawBaseUrl);
  if (!validation.valid) {
    throw new Error(validation.error || '请填写有效的 ComfyUI 服务地址。');
  }
  const baseUrl = validation.normalized;
  const cleanNodeId = preferredNodeId.trim();

  let pickedPromptId = '';
  let resolvedImg: ResolvedComfyOutputImage | null = null;

  // 1. Try the tile's last submitted promptId first
  if (preferredPromptId) {
    const target = buildComfyRequestTarget(
      baseUrl,
      `/history/${encodeURIComponent(preferredPromptId)}`
    );
    const res = await fetchWithLinkedAbort(
      target.url,
      { method: 'GET', headers: target.headers, cache: 'no-store' },
      undefined,
      15_000
    ).catch(() => null);
    if (res?.ok) {
      const json = await res.json().catch(() => null);
      const rec = json?.[preferredPromptId];
      const img = extractComfyOutputImage(rec?.outputs, cleanNodeId);
      if (img) {
        pickedPromptId = preferredPromptId;
        resolvedImg = img;
      }
    }
  }

  // 2. Fall back to scanning full /history in reverse order (newest completed job first)
  if (!resolvedImg) {
    const allTarget = buildComfyRequestTarget(baseUrl, '/history');
    const allRes = await fetchWithLinkedAbort(
      allTarget.url,
      { method: 'GET', headers: allTarget.headers, cache: 'no-store' },
      undefined,
      15_000
    );
    if (!allRes.ok) {
      throw new Error(formatComfyHttpError(allRes.status, '读取 ComfyUI 历史记录', allTarget.displayUrl));
    }
    const allJson = (await allRes.json().catch(() => null)) as Record<
      string,
      { outputs?: Record<string, unknown>; prompt?: unknown[] }
    > | null;
    if (!allJson || typeof allJson !== 'object') {
      throw new Error('ComfyUI 历史记录为空，尚未检测到已完成的出图任务。');
    }

    // Sort by prompt queue number descending when available, otherwise reverse insertion order
    const entries = Object.entries(allJson).sort(([, a], [, b]) => {
      const numA = Array.isArray(a?.prompt) && typeof a.prompt[0] === 'number' ? a.prompt[0] : -1;
      const numB = Array.isArray(b?.prompt) && typeof b.prompt[0] === 'number' ? b.prompt[0] : -1;
      return numB - numA;
    });

    for (const [pid, rec] of entries) {
      const img = extractComfyOutputImage(rec?.outputs, cleanNodeId);
      if (img) {
        pickedPromptId = pid;
        resolvedImg = img;
        break;
      }
    }
  }

  if (!resolvedImg) {
    throw new Error('ComfyUI 历史记录中未找到包含输出图像的已完成任务。');
  }

  const viewTarget = buildComfyRequestTarget(baseUrl, '/view', {
    filename: resolvedImg.filename,
    subfolder: resolvedImg.subfolder,
    type: resolvedImg.type,
  });
  const viewRes = await fetchWithLinkedAbort(
    viewTarget.url,
    { method: 'GET', headers: viewTarget.headers, cache: 'no-store' },
    undefined,
    60_000
  );
  if (!viewRes.ok) {
    throw new Error(formatComfyHttpError(viewRes.status, '拉取 ComfyUI 历史出图', viewTarget.displayUrl));
  }
  const blob = await viewRes.blob();
  if (!blob || blob.size === 0) {
    throw new Error('ComfyUI 返回了空图像文件。');
  }
  const imageDataUrl = await blobToDataUrl(blob);

  return {
    imageDataUrl,
    filename: resolvedImg.filename,
    resolvedNodeId: resolvedImg.resolvedNodeId,
    promptId: pickedPromptId,
  };
}

async function executeGeminiJob(params: {
  referenceDataUrl: string;
  directionDescription: string;
  neighborAnchors: Array<{ side: string; pixels: number; percent: number }>;
  overlapXPercent: number;
  overlapYPercent: number;
  positivePrompt: string;
  negativePrompt: string;
  geminiConfig: GenerationPayload['geminiConfig'];
  signal?: AbortSignal;
  onProgress?: (stageText: string) => void;
}): Promise<GenerationResult> {
  const {
    referenceDataUrl,
    directionDescription,
    neighborAnchors,
    overlapXPercent,
    overlapYPercent,
    positivePrompt,
    negativePrompt,
    geminiConfig,
    signal,
    onProgress,
  } = params;

  throwIfAborted(signal);
  onProgress?.(`正在调用 Nano Banana (${geminiConfig.model}) 生成...`);
  const { mimeType, base64 } = parseDataUrl(referenceDataUrl);

  let res: Response;
  try {
    res = await fetchWithLinkedAbort(
      '/api/generate-tile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceImageBase64: base64,
          referenceMimeType: mimeType,
          directionDescription,
          neighborAnchors,
          overlapXPercent,
          overlapYPercent,
          positivePrompt,
          negativePrompt,
          model: geminiConfig.model,
          aspectRatio: geminiConfig.aspectRatio,
          imageSize: geminiConfig.imageSize,
        }),
      },
      signal,
      180_000
    );
  } catch (err) {
    if (isAbortError(err, signal)) {
      throw createAbortError();
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new Error('Gemini 生图请求超时（180s），请重试或切换更快的模型。');
    }
    throw new Error('网络请求失败：无法连接服务端 /api/generate-tile 接口，请检查网络连接。');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Gemini 生图失败（HTTP ${res.status}）`);
  }

  if (!data?.imageDataUrl) {
    throw new Error('服务端未返回有效图像数据，请重试。');
  }

  throwIfAborted(signal);
  return {
    imageDataUrl: data.imageDataUrl,
    engine: 'gemini',
    modelInfo: data.modelUsed || geminiConfig.model,
  };
}

export async function generateTile(payload: GenerationPayload): Promise<GenerationResult> {
  if (payload.engine === 'comfyui') {
    return executeComfyUIJob({
      comfyConfig: payload.comfyConfig,
      referenceDataUrl:
        payload.composite.comfyInpaintReferenceDataUrl || payload.composite.referenceDataUrl,
      maskDataUrl: payload.composite.maskDataUrl,
      comfyPadContext: payload.composite.comfyPadContext,
      centerStyleReferenceDataUrl: payload.composite.centerStyleReferenceDataUrl,
      inferWidth: payload.composite.inferWidth,
      inferHeight: payload.composite.inferHeight,
      targetWidth: payload.composite.width,
      targetHeight: payload.composite.height,
      alignmentStep: payload.composite.alignmentStep,
      outpaintDirections: payload.composite.outpaintDirections,
      positivePrompt: payload.positivePrompt,
      negativePrompt: payload.negativePrompt,
      fileTag: `${payload.targetCol}_${payload.targetRow}`,
      taskId: payload.taskId,
      signal: payload.signal,
      onProgress: payload.onProgress,
      onPromptSubmitted: payload.onPromptSubmitted,
    });
  }

  return executeGeminiJob({
    referenceDataUrl: payload.composite.referenceDataUrl,
    directionDescription: payload.composite.directionDescription,
    neighborAnchors: payload.composite.anchors.map((a) => ({
      side: a.side,
      pixels:
        a.side === 'left' || a.side === 'right'
          ? a.pixelsX
          : a.side === 'up' || a.side === 'down'
            ? a.pixelsY
            : Math.min(a.pixelsX, a.pixelsY),
      percent: a.percent,
    })),
    overlapXPercent: payload.overlapXPercent,
    overlapYPercent: payload.overlapYPercent,
    positivePrompt: payload.positivePrompt,
    negativePrompt: payload.negativePrompt,
    geminiConfig: payload.geminiConfig,
    signal: payload.signal,
    onProgress: payload.onProgress,
  });
}

export async function runLocalInpaint(payload: LocalInpaintPayload): Promise<GenerationResult> {
  if (payload.engine === 'comfyui') {
    return executeComfyUIJob({
      comfyConfig: payload.comfyConfig,
      referenceDataUrl: payload.referenceDataUrl,
      maskDataUrl: payload.maskDataUrl,
      positivePrompt: payload.positivePrompt,
      negativePrompt: payload.negativePrompt,
      fileTag: 'inpaint_seam',
      taskId: payload.taskId,
      signal: payload.signal,
      onProgress: payload.onProgress,
      onPromptSubmitted: payload.onPromptSubmitted,
    });
  }

  return executeGeminiJob({
    referenceDataUrl: payload.referenceDataUrl,
    directionDescription: payload.directionDescription,
    neighborAnchors: [],
    overlapXPercent: 0,
    overlapYPercent: 0,
    positivePrompt: payload.positivePrompt,
    negativePrompt: payload.negativePrompt,
    geminiConfig: { ...payload.geminiConfig, aspectRatio: '1:1' },
    signal: payload.signal,
    onProgress: payload.onProgress,
  });
}
