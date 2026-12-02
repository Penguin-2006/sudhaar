## Feature: chunk(array, size)

Please add `chunk(array, size)` to `src/array.js` and export it.
- `chunk([1, 2, 3, 4, 5], 2)` → `[[1, 2], [3, 4], [5]]`
- `chunk([], 3)` → `[]`
- `size` must be a positive integer, otherwise throw a `RangeError`.
- It must not modify the input array.
Please add tests too.
