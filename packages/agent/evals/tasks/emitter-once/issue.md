## once() listeners run every time

```js
const e = new Emitter();
e.once("ping", handler);
e.emit("ping"); e.emit("ping");
```
`handler` runs twice. It should run once. Also `off("ping", handler)` should be able to remove a `once` listener before it fires, and removing a listener while `emit` is running must not skip the next listener.
