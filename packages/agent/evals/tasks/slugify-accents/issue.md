## slugify produces ugly slugs

`slugify("Crème Brûlée -- Recipe!")` returns `"crme-brle----recipe"`.
Expected `"creme-brulee-recipe"`: accents should become plain letters, runs of separators should collapse to one dash, and there should be no dash at the start or end.
