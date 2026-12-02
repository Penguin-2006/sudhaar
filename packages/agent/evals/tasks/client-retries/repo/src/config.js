const DEFAULTS = { retries: 0, timeoutMs: 1000 };

export function resolveConfig(options = {}) {
  const config = { ...DEFAULTS, ...options };
  if (!Number.isInteger(config.retries) || config.retries < 0) throw new RangeError("retries must be a non-negative integer");
  return config;
}
