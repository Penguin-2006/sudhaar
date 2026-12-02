## Amounts use Western grouping

`formatINR(1234567)` returns `"₹1,234,567.00"`. In India we group as lakhs and crores: it should be `"₹12,34,567.00"`.
Negative amounts should look like `"-₹1,500.50"`. Please do not use `Intl` (our runtime ships without full ICU).
