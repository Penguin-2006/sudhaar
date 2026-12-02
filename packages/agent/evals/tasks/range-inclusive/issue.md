## range() should include the end value

The README says `range(1, 5)` returns `[1, 2, 3, 4, 5]`, but it returns `[1, 2, 3, 4]`.
A negative step should also work: `range(5, 1, -2)` should give `[5, 3, 1]`. Right now it returns an empty array.
