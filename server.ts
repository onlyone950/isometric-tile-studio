import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_GEMINI_IMAGE_MODELS = new Set([
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-3',
  'gemini-3-pro-image',
]);

const ALLOWED_ASPECT_RATIOS = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 180_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

const ALLOWED_COMFY_PROXY_PATHS: Array<{ method: string; pattern: RegExp }> = [
  { method: 'GET', pattern: /^\/system_stats$/ },
  { method: 'GET', pattern: /^\/object_info$/ },
  { method: 'GET', pattern: /^\/queue$/ },
  { method: 'POST', pattern: /^\/queue$/ },
  { method: 'POST', pattern: /^\/interrupt$/ },
  { method: 'POST', pattern: /^\/upload\/image$/ },
  { method: 'POST', pattern: /^\/prompt$/ },
  { method: 'GET', pattern: /^\/history$/ },
  { method: 'GET', pattern: /^\/history\/[a-zA-Z0-9_-]{1,128}$/ },
  { method: 'GET', pattern: /^\/view$/ },
];

function isPrivateLanIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '');
  if (clean === '127.0.0.1' || clean === '::1' || clean === '0.0.0.0') return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  return false;
}

function isLoopbackRequest(req: express.Request): boolean {
  // Never allow proxy on Cloud Run or behind any reverse-proxy forwarded header
  if (process.env.K_SERVICE || req.headers['x-forwarded-for']) return false;
  const remoteAddr = req.socket?.remoteAddress || '';
  const isLocalSocket = isPrivateLanIp(remoteAddr);
  const rawHost = (req.headers.host || '').toLowerCase();
  const hostOnly = rawHost.startsWith('[')
    ? rawHost.slice(0, rawHost.indexOf(']') + 1)
    : rawHost.split(':')[0];
  const isLocalHostHeader =
    hostOnly === 'localhost' ||
    hostOnly === '[::1]' ||
    hostOnly === '::1' ||
    isPrivateLanIp(hostOnly);
  return isLocalSocket && isLocalHostHeader;
}

function parseAllowedComfyTarget(rawHeader: string | undefined): {
  hostname: string;
  port: number;
} | null {
  const candidate = (rawHeader || process.env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').trim();
  const allowLanProxy = process.env.COMFYUI_ALLOW_LAN_PROXY === 'true';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost';
    const isAllowedLan = allowLanProxy && isPrivateLanIp(host);
    if (!isLoopback && !isAllowedLan) return null;
    const port = parsed.port ? Number(parsed.port) : 80;
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    return { hostname: host === 'localhost' ? '127.0.0.1' : host, port };
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();

  // Local-only direct loopback proxy to ComfyUI (mounted BEFORE express.json to stream raw multipart uploads).
  // Bypasses browser CORS, system HTTP_PROXY 502s, Host/Origin 403s, and Keep-Alive socket resets.
  app.use('/api/comfy-proxy', (req, res) => {
    if (!isLoopbackRequest(req)) {
      res.status(403).json({
        error:
          '本地 ComfyUI 强制直连代理仅在本机运行（http://localhost:3000）时生效。请将应用运行在本机即可自动免跨域直连。',
      });
      return;
    }

    const rawHeader =
      typeof req.headers['x-comfy-target'] === 'string' ? req.headers['x-comfy-target'] : undefined;
    const target = parseAllowedComfyTarget(rawHeader);
    if (!target) {
      res.status(400).json({
        error:
          process.env.COMFYUI_ALLOW_LAN_PROXY === 'true'
            ? '仅允许转发至本机或局域网私有 IP（192.168.x.x / 10.x.x.x / 172.16-31.x.x）的 HTTP 端口（1024-65535）。'
            : '仅允许转发至本机 http://127.0.0.1:<端口> 或 http://localhost:<端口>（端口 1024-65535）。如需转发局域网 GPU 服务器，请在 .env 设置 COMFYUI_ALLOW_LAN_PROXY=true。',
      });
      return;
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const cleanPathname = reqUrl.pathname;
    const isAllowedEndpoint = ALLOWED_COMFY_PROXY_PATHS.some(
      (rule) => rule.method === req.method && rule.pattern.test(cleanPathname)
    );
    if (!isAllowedEndpoint) {
      res.status(403).json({
        error: `不支持通过本地代理访问该 ComfyUI 路径：${req.method} ${cleanPathname}`,
      });
      return;
    }

    const isBodylessMethod = req.method === 'GET' || req.method === 'HEAD';
    const forwardHeaders: http.OutgoingHttpHeaders = {
      host: `${target.hostname}:${target.port}`,
      connection: 'close',
    };
    if (!isBodylessMethod) {
      if (req.headers['content-type']) {
        forwardHeaders['content-type'] = req.headers['content-type'];
      }
      if (req.headers['content-length']) {
        forwardHeaders['content-length'] = req.headers['content-length'];
      }
      if (req.headers['transfer-encoding']) {
        forwardHeaders['transfer-encoding'] = req.headers['transfer-encoding'];
      }
    }
    if (req.headers.accept) {
      forwardHeaders.accept = req.headers.accept;
    }

    let clientAborted = false;

    const proxyReq = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        family: 4,
        path: `${cleanPathname}${reqUrl.search}`,
        method: req.method,
        headers: forwardHeaders,
        agent: false,
        timeout: 60_000,
      },
      (proxyRes) => {
        if (res.headersSent || clientAborted) {
          proxyRes.resume();
          return;
        }
        const status = proxyRes.statusCode || 502;
        const contentType = proxyRes.headers['content-type'];
        if (contentType) {
          res.setHeader('Content-Type', contentType);
        }
        const contentLength = proxyRes.headers['content-length'];
        if (contentLength) {
          res.setHeader('Content-Length', contentLength);
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(status);
        proxyRes.on('error', () => {
          if (!res.writableEnded) {
            res.end();
          }
        });
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('ETIMEDOUT'));
    });

    proxyReq.on('error', (err) => {
      if (clientAborted || res.writableEnded) return;
      if (res.headersSent) {
        res.end();
        return;
      }
      const code = (err as NodeJS.ErrnoException).code || err.message;
      const isRefused = code === 'ECONNREFUSED';
      res.status(isRefused ? 502 : 504).json({
        code,
        error: isRefused
          ? `本机 ComfyUI 未在 http://${target.hostname}:${target.port} 监听。请先启动本地 ComfyUI 并核对端口号。`
          : `连接本机 ComfyUI（http://${target.hostname}:${target.port}）失败：${code}`,
      });
    });

    // Only abort upstream request when the HTTP response closes prematurely (client aborted).
    // Do NOT bind this to req.on('close'), which fires in Node 18+ as soon as the request body finishes reading!
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
        if (!proxyReq.destroyed) {
          proxyReq.destroy();
        }
      }
    });

    req.on('error', () => {
      clientAborted = true;
      if (!proxyReq.destroyed) {
        proxyReq.destroy();
      }
    });

    if (isBodylessMethod) {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  });

  app.use(express.json({ limit: '40mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/generate-tile', async (req, res) => {
    try {
      const {
        referenceImageBase64,
        referenceMimeType = 'image/png',
        directionDescription = '',
        neighborAnchors = [],
        overlapXPercent = 15,
        overlapYPercent = 10,
        positivePrompt = '',
        negativePrompt = '',
        model = 'gemini-3.1-flash-lite-image',
        aspectRatio = '16:9',
        imageSize = '1K',
      } = req.body ?? {};

      if (!referenceImageBase64 || typeof referenceImageBase64 !== 'string') {
        res.status(400).json({
          error: '缺少边缘重叠参考图数据，请先选择包含相邻区块的扩图槽位。',
        });
        return;
      }

      const selectedModel = ALLOWED_GEMINI_IMAGE_MODELS.has(model)
        ? model
        : 'gemini-3.1-flash-lite-image';

      const validAspectRatio = ALLOWED_ASPECT_RATIOS.has(aspectRatio)
        ? aspectRatio
        : '16:9';

      const ai = getGeminiClient();

      const anchorText =
        Array.isArray(neighborAnchors) && neighborAnchors.length > 0
          ? neighborAnchors
              .map(
                (a: { side?: string; pixels?: number; percent?: number }) =>
                  `${a.side} edge (${a.percent}% / ${a.pixels}px)`
              )
              .join(', ')
          : 'the visible painted border strip';

      const oppositeMap: Record<string, string> = {
        right: 'LEFT',
        left: 'RIGHT',
        down: 'TOP',
        up: 'BOTTOM',
      };
      const blankSides = Array.isArray(neighborAnchors)
        ? Array.from(
            new Set(
              neighborAnchors
                .map((a: { side?: string }) => (a.side ? oppositeMap[a.side] : ''))
                .filter(Boolean)
            )
          )
        : [];
      const blankDirectionHint =
        blankSides.length > 0
          ? `Outpaint target region: fill the blank dark area on the ${blankSides.join(' and ')} side(s) of the canvas, expanding seamlessly outward from the preserved edge strip(s).`
          : '';

      const outpaintInstruction = [
        'You are a professional 2D isometric game environment artist performing seamless map tile outpainting.',
        'The attached reference image is a partial map tile where the existing painted strip(s) along the edge(s) come directly from adjacent map tiles, and the remaining solid/blank area must be seamlessly painted.',
        `Anchored overlap border(s) to preserve faithfully: ${anchorText}.`,
        blankDirectionHint,
        directionDescription ? `Expansion context: ${directionDescription}.` : '',
        `Horizontal tile overlap: ${overlapXPercent}%, vertical tile overlap: ${overlapYPercent}%.`,
        'CRITICAL RULES:',
        '1. Preserve the exact artwork, geometry, colors, stone/roof lines, shadows, and textures inside the provided edge overlap strips without shifting or warping them so this tile aligns seamlessly with adjacent tiles.',
        '2. Maintain strict 2:1 axonometric isometric top-down game camera perspective across the entire generated tile.',
        '3. Fill 100% of the blank canvas area naturally, extending pathways, walls, foliage, courtyards, and terrain with matching lighting, brushwork, and atmosphere.',
        '4. Do NOT add UI frames, borders, labels, watermarks, text, or characters.',
        positivePrompt ? `Scene & style direction: ${positivePrompt}` : '',
        negativePrompt ? `Strictly avoid: ${negativePrompt}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const responseFormat: {
        type: 'image';
        aspect_ratio: string;
        image_size?: '1K' | '2K' | '4K';
      } = {
        type: 'image',
        aspect_ratio: validAspectRatio,
      };

      if (
        (selectedModel === 'gemini-nano-banana-3' ||
          selectedModel === 'gemini-3-pro-image') &&
        (imageSize === '1K' || imageSize === '2K' || imageSize === '4K')
      ) {
        responseFormat.image_size = imageSize;
      }

      const interaction = await ai.interactions.create({
        model: selectedModel,
        input: [
          {
            type: 'image',
            mime_type: referenceMimeType,
            data: referenceImageBase64,
          },
          {
            type: 'text',
            text: outpaintInstruction,
          },
        ],
        response_format: responseFormat,
        store: false,
      });

      let outputImage = interaction.output_image;
      if (!outputImage?.data && Array.isArray(interaction.steps)) {
        for (const step of interaction.steps) {
          if (step.type === 'model_output' && Array.isArray(step.content)) {
            for (const block of step.content) {
              if (block.type === 'image' && block.data) {
                outputImage = block;
                break;
              }
            }
          }
          if (outputImage?.data) break;
        }
      }

      if (!outputImage?.data) {
        res.status(502).json({
          error:
            'Gemini 接口已响应，但未返回图像内容。请尝试调整提示词或切换模型后重试。',
        });
        return;
      }

      const mimeType = outputImage.mime_type || 'image/png';
      res.json({
        imageDataUrl: `data:${mimeType};base64,${outputImage.data}`,
        mimeType,
        modelUsed: selectedModel,
      });
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      const msg = errorObj?.message || '未知错误';

      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(401).json({
          code: 'API_KEY_MISSING',
          error:
            '服务端未配置 GEMINI_API_KEY。请在 AI Studio 的 Settings > Secrets 中配置已开启计费的 Gemini API Key，或切换到“本地 ComfyUI”模式。',
        });
        return;
      }

      const status = typeof errorObj?.status === 'number' ? errorObj.status : 500;

      if (status === 401 || status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(403).json({
          code: 'PERMISSION_DENIED',
          error:
            'Gemini API 鉴权失败（401/403）。请检查 AI Studio Settings > Secrets 中的 API Key 是否有效且已启用计费权限，或改用本地 ComfyUI 模式。',
          detail: msg,
        });
        return;
      }

      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          code: 'RESOURCE_EXHAUSTED',
          error:
            'Gemini API 额度或速率受限（429）。Nano Banana 图像模型需要绑定计费的 API Key；请在 Settings > Secrets 中配置计费 Key，或切换到本地 ComfyUI 无限生图。',
          detail: msg,
        });
        return;
      }

      res.status(status >= 400 && status < 600 ? status : 500).json({
        code: 'GENERATION_FAILED',
        error: `Gemini 扩图请求失败：${msg}`,
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Isometric Map Stitcher server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
