export class Emitter {
  constructor() {
    this.listeners = new Map();
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
    return this;
  }

  once(event, fn) {
    return this.on(event, fn);
  }

  off(event, fn) {
    const list = this.listeners.get(event);
    if (!list) return this;
    const index = list.indexOf(fn);
    if (index !== -1) list.splice(index, 1);
    return this;
  }

  emit(event, ...args) {
    const list = this.listeners.get(event) ?? [];
    for (const fn of list) fn(...args);
    return list.length > 0;
  }
}
