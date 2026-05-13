// --- 错误分类 ---

/** 用于判断流内 / onError 中的错误是否适合触发重试 */
export function looksLikeNetworkOrTlsFailure(error: unknown): boolean {
  const s =
    error instanceof Error
      ? `${error.message}\n${String((error as Error & { cause?: unknown }).cause)}`
      : String(error);
  return /ECONNRESET|EPIPE|ETIMEDOUT|TLS|socket|UND_ERR|UND_ERR_CONNECT_TIMEOUT|Connect Timeout|Cannot connect to API|other side closed|fetch failed|network/i.test(
    s,
  );
}

export function isRetryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const message = error.message || '';

  // HTTP 状态码判断
  const statusMatch = message.match(/(\d{3})/);
  if (statusMatch) {
    const status = parseInt(statusMatch[1]);
    if ([429, 529, 408].includes(status)) return true;
    if (status >= 500 && status < 600) return true;
    if (status >= 400 && status < 500) return false;
  }

  // 网络错误
  if (message.includes('ECONNRESET') || message.includes('EPIPE')) return true;
  if (message.includes('ETIMEDOUT') || message.includes('timeout')) return true;
  if (message.includes('fetch failed') || message.includes('network'))
    return true;
  // NoOutputGenerated 多为 prompt/校验失败或上游空响应，重试同一 payload 通常无效

  return false;
}

// --- 指数退避 + 随机抖动 ---

export function calculateDelay(
  attempt: number,
  baseMs = 500,
  maxMs = 30000,
): number {
  const exponential = baseMs * Math.pow(2, attempt - 1);
  const capped = Math.min(exponential, maxMs);
  const jitterRange = capped * 0.25;
  const jittered = capped + (Math.random() * 2 - 1) * jitterRange;
  return Math.max(0, Math.round(jittered));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
