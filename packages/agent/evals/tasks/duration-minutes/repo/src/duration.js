export function parseDuration(text) {
  const match = /^(\d+)h$/.exec(text);
  if (!match) throw new TypeError("Invalid duration");
  return Number(match[1]) * 3600 * 1000;
}
