## Pagination shows an extra empty page

With 20 items and 10 per page, `paginate(items, 1, 10).totalPages` is 3 and page 3 is empty. It should be 2.
Also, asking for a page past the end should return an empty `items` array (not throw), and page numbers below 1 should throw a `RangeError`.
