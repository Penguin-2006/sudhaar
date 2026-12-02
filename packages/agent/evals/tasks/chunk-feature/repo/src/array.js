export function unique(array) {
  return [...new Set(array)];
}

export function last(array) {
  return array.length ? array[array.length - 1] : undefined;
}
