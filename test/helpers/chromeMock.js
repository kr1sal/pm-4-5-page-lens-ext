function emitter() {
  const listeners = [];
  return {
    addListener: (fn) => listeners.push(fn),
    listeners,
    fire: (...args) => Promise.all(listeners.map((fn) => fn(...args))),
    clear: () => { listeners.length = 0; }
  };
}

export function createChrome() {
  const data = { local: {}, sync: {} };
  const onChanged = emitter();
  const state = {
    badgeText: '',
    badgeColor: null,
    menus: [],
    tabs: [],
    activeTab: null,
    optionsOpened: 0,
    createdTabs: []
  };

  function area(name) {
    const store = data[name];
    return {
      async get(keys) {
        if (keys === null || keys === undefined) return structuredClone(store);
        if (typeof keys === 'string') return keys in store ? { [keys]: structuredClone(store[keys]) } : {};
        if (Array.isArray(keys)) {
          return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
        }
        const out = {};
        for (const [k, def] of Object.entries(keys)) out[k] = k in store ? structuredClone(store[k]) : structuredClone(def);
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: store[k], newValue: structuredClone(v) };
          store[k] = structuredClone(v);
        }
        onChanged.fire(changes, name);
      },
      async remove(keys) {
        for (const k of [].concat(keys)) delete store[k];
      },
      async clear() {
        for (const k of Object.keys(store)) delete store[k];
      }
    };
  }

  const chrome = {
    storage: { local: area('local'), sync: area('sync'), onChanged },
    action: {
      async setBadgeText({ text }) { state.badgeText = text; },
      async setBadgeBackgroundColor({ color }) { state.badgeColor = color; }
    },
    contextMenus: {
      removeAll(cb) { state.menus = []; cb && cb(); },
      create(props) {
        if (state.menus.some((m) => m.id === props.id)) throw new Error(`Cannot create item with duplicate id ${props.id}`);
        state.menus.push(props);
      },
      onClicked: emitter()
    },
    commands: { onCommand: emitter() },
    runtime: {
      onInstalled: emitter(),
      onStartup: emitter(),
      onMessage: emitter(),
      openOptionsPage() { state.optionsOpened++; }
    },
    tabs: {
      async query() { return state.activeTab ? [state.activeTab] : []; },
      async create(props) { state.createdTabs.push(props); return props; }
    }
  };

  const sleep = () => {
    chrome.contextMenus.onClicked.clear();
    chrome.commands.onCommand.clear();
    chrome.runtime.onInstalled.clear();
    chrome.runtime.onStartup.clear();
    onChanged.clear();
  };

  return { chrome, state, data, sleep };
}

export const settle = () => new Promise((resolve) => setImmediate(resolve));

export function dispatchMessage(listeners, message, sender = {}) {
  return new Promise((resolve) => {
    let waiting = false;
    let answered = false;
    const respond = (value) => { answered = true; resolve(value); };
    for (const listener of listeners) {
      if (listener(message, sender, respond) === true) waiting = true;
    }
    if (!waiting && !answered) resolve(undefined);
  });
}
