## CSV import breaks on commas inside quotes

A row like `1,"Sharma, Mahi",Delhi` is split into four fields instead of three.
`parseCSV` should follow the usual rules: fields can be wrapped in double quotes, a quoted field can contain commas and newlines, and `""` inside quotes is a literal quote. Lines can end with `\n` or `\r\n`.
