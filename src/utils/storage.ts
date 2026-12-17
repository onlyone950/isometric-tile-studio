export interface StorageWriteResult {
  ok: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

/**
 * Safely reads and merges a JSON object from localStorage with explicit fallback.
 */
export function readStorageJson<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }
    return { ...fallback, ...(parsed as Partial<T>) };
  } catch {
    return fallback;
  }
}

/**
 * Safely reads a JSON array from localStorage with explicit fallback.
 */
export function readStorageArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Safely reads a string value from localStorage.
 */
export function readStorageString(key: string, fallback = ''): string {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? raw : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Safely writes JSON to localStorage and surfaces QuotaExceededError instead of silently dropping data.
 */
export function writeStorageJson(key: string, value: unknown): StorageWriteResult {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' ||
        err.code === 22 ||
        err.code === 1014 ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return {
      ok: false,
      quotaExceeded: isQuota,
      error: isQuota
        ? '浏览器本地存储空间已满，部分设置未能持久化保存。请清理不需要的自定义锚点图或导出工程备份。'
        : err instanceof Error
          ? err.message
          : '写入本地存储失败',
    };
  }
}

export function writeStorageString(key: string, value: string): StorageWriteResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return {
      ok: false,
      quotaExceeded: isQuota,
      error: isQuota ? '浏览器本地存储空间已满' : '写入本地存储失败',
    };
  }
}
