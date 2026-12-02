## `retries` option has no effect

`createClient({ retries: 3 })` still gives up after the first failure. The option is read in `src/config.js` but `src/client.js` never uses it.
The client should retry a failing call up to `retries` extra times (so `retries: 3` means at most 4 attempts) and then throw the last error. Default stays `retries: 0`.
