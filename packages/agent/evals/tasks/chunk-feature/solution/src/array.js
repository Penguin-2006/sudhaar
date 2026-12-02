export function unique(array) {
  return [...new Set(array)];
}

export function last(array) {
  return array.length ? array[array.length - 1] : undefined;
}

export function chunk(array, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError("size must be a positive integer");
  const out = [];
  for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
  return out;
}
