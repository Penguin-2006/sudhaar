## parseDuration only understands hours

`parseDuration("1h30m")` throws "Invalid duration". Please support `h`, `m` and `s` units in any combination, in that order, e.g. `"2h"`, `"45m"`, `"1h30m"`, `"1m5s"`. The result is in milliseconds.
Invalid strings like `""`, `"abc"` or `"5x"` should still throw a `TypeError`.
