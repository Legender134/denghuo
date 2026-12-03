export function createStore() {
  const listeners = new Set();
  const store = {
    state: null,
    view: 'overview',
    navigationSerial: 0,
    setState(snapshot) {
      store.state = snapshot;
      for (const listener of listeners) listener(snapshot);
    },
    setView(next) {
      if (store.view !== next) store.navigationSerial++;
      store.view = next;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}
