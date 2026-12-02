export function paginate(items, page, perPage = 10) {
  const totalPages = Math.floor(items.length / perPage) + 1;
  const start = (page - 1) * perPage;
  return {
    items: items.slice(start, start + perPage),
    page,
    totalPages,
    hasNext: page < totalPages,
  };
}
