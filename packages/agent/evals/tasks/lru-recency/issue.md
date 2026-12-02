## LRUCache evicts the wrong entry

With capacity 2: `set("a")`, `set("b")`, `get("a")`, `set("c")` evicts `a`, but `a` was used most recently so `b` should be evicted.
Also `set` on an existing key should update the value and make it most recent without evicting anything.
