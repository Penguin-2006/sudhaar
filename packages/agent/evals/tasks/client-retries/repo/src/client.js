import { resolveConfig } from "./config.js";

export function createClient(options) {
  const config = resolveConfig(options);
  return {
    config,
    async call(fn) {
      return fn();
    },
  };
}
