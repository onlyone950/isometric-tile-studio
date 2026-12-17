export const COMFYUI_BASE_URL_STORAGE_KEY = 'chenjie_iso_comfy_base_url_v1';

const FALLBACK_COMFYUI_BASE_URL = 'http://127.0.0.1:8188';

export function normalizeComfyBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';

  // Allow explicit relative reverse-proxy path if the user configures one (e.g. "/custom-proxy")
  if (trimmed.startsWith('/')) {
    const cleaned = trimmed.replace(/\/+$/, '');
    return cleaned || '/';
  }

  // Standard http:// or https:// URL
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }

  // Convenience normalization for bare host:port like "127.0.0.1:8188" or "localhost:8188"
  if (/^[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(trimmed)) {
    return `http://${trimmed}`.replace(/\/+$/, '');
  }

  return trimmed.replace(/\/+$/, '');
}

const envBaseUrl =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_COMFYUI_BASE_URL || '';

export const DEFAULT_COMFYUI_BASE_URL: string =
  normalizeComfyBaseUrl(envBaseUrl) || FALLBACK_COMFYUI_BASE_URL;

export interface ComfyBaseUrlValidation {
  valid: boolean;
  normalized: string;
  error?: string;
  warning?: string;
}

export function validateComfyBaseUrl(rawUrl: string): ComfyBaseUrlValidation {
  const normalized = normalizeComfyBaseUrl(rawUrl);
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      error: `请填写 ComfyUI 服务地址（例如 ${DEFAULT_COMFYUI_BASE_URL}）。`,
    };
  }

  if (normalized.startsWith('/')) {
    return {
      valid: true,
      normalized,
    };
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalized,
        error: 'ComfyUI 地址仅支持 http://、https:// 或以 / 开头的相对路径。',
      };
    }

    let warning: string | undefined;
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      parsed.protocol === 'http:'
    ) {
      const isLoopback =
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '[::1]';
      warning = isLoopback
        ? '当前为云端预览页面，无法直接访问你电脑的 127.0.0.1。请在本机运行本应用（http://localhost:3000），将自动强制本机直连且无跨域限制。'
        : '当前页面运行在 HTTPS 下，访问非本机 HTTP 地址可能会被浏览器安全策略拦截。';
    }

    return {
      valid: true,
      normalized,
      warning,
    };
  } catch {
    return {
      valid: false,
      normalized,
      error: `ComfyUI 地址格式无效（当前输入：${rawUrl.trim()}），请输入完整地址如 ${DEFAULT_COMFYUI_BASE_URL}。`,
    };
  }
}

export function buildComfyUrl(
  baseUrl: string,
  endpointPath: string,
  query?: Record<string, string | number | boolean | undefined | null>
): string {
  const validation = validateComfyBaseUrl(baseUrl);
  if (!validation.valid) {
    throw new Error(validation.error || 'ComfyUI 服务地址无效');
  }

  const base = validation.normalized === '/' ? '' : validation.normalized;
  const cleanPath = endpointPath
    ? endpointPath.startsWith('/')
      ? endpointPath
      : `/${endpointPath}`
    : '';

  let url = `${base}${cleanPath}`;

  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) {
      url += (url.includes('?') ? '&' : '?') + qs;
    }
  }

  return url;
}

export function getCurrentPageOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

export function isRunningOnLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host === '::1'
  ) {
    return true;
  }
  if (window.location.protocol === 'http:') {
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  }
  return false;
}

function isPrivateLanHost(host: string): boolean {
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

const allowLanProxyEnv =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_COMFYUI_ALLOW_LAN_PROXY === 'true';

export function canUseLocalComfyProxy(rawBaseUrl: string): boolean {
  if (!isRunningOnLocalhost()) return false;
  const normalized = normalizeComfyBaseUrl(rawBaseUrl);
  if (!normalized || normalized.startsWith('/')) return false;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost') return true;
    return allowLanProxyEnv && isPrivateLanHost(host);
  } catch {
    return false;
  }
}

export interface ComfyRequestTarget {
  url: string;
  displayUrl: string;
  headers: Record<string, string>;
  viaLocalProxy: boolean;
}

export function buildComfyRequestTarget(
  baseUrl: string,
  endpointPath: string,
  query?: Record<string, string | number | boolean | undefined | null>
): ComfyRequestTarget {
  const directUrl = buildComfyUrl(baseUrl, endpointPath, query);
  const validation = validateComfyBaseUrl(baseUrl);
  // Force direct server-side loopback connection whenever running locally (completely eliminates CORS)
  if (validation.valid && canUseLocalComfyProxy(validation.normalized)) {
    const cleanPath = endpointPath
      ? endpointPath.startsWith('/')
        ? endpointPath
        : `/${endpointPath}`
      : '';
    let proxyUrl = `/api/comfy-proxy${cleanPath}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          params.set(k, String(v));
        }
      }
      const qs = params.toString();
      if (qs) {
        proxyUrl += `?${qs}`;
      }
    }
    return {
      url: proxyUrl,
      displayUrl: directUrl,
      headers: {
        'X-Comfy-Target': validation.normalized,
      },
      viaLocalProxy: true,
    };
  }

  return {
    url: directUrl,
    displayUrl: directUrl,
    headers: {},
    viaLocalProxy: false,
  };
}

export function loadStoredComfyBaseUrl(fallback = DEFAULT_COMFYUI_BASE_URL): string {
  try {
    const stored = localStorage.getItem(COMFYUI_BASE_URL_STORAGE_KEY);
    if (stored && stored.trim()) {
      const normalized = normalizeComfyBaseUrl(stored);
      // Automatically migrate legacy "/comfy" proxy path back to explicit ComfyUI URL
      if (normalized === '/comfy') {
        localStorage.setItem(COMFYUI_BASE_URL_STORAGE_KEY, DEFAULT_COMFYUI_BASE_URL);
        return DEFAULT_COMFYUI_BASE_URL;
      }
      return normalized;
    }
  } catch {
    // ignore storage read error
  }
  const normalizedFallback = normalizeComfyBaseUrl(fallback);
  if (!normalizedFallback || normalizedFallback === '/comfy') {
    return DEFAULT_COMFYUI_BASE_URL;
  }
  return normalizedFallback;
}

export function saveStoredComfyBaseUrl(rawUrl: string): string {
  const normalized = normalizeComfyBaseUrl(rawUrl);
  try {
    if (normalized) {
      localStorage.setItem(COMFYUI_BASE_URL_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(COMFYUI_BASE_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage write error
  }
  return normalized;
}
