import { resolveConfig } from "./config.js";

export function createClient(options) {
  const config = resolveConfig(options);
  return {
    config,
    async call(fn) {
      let lastError;
      for (let attempt = 0; attempt <= config.retries; attempt += 1) {
        try {
          return await fn();
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    },
  };
}
