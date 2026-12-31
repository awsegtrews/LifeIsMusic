// Talks to the Swift side of the app. Every command returns a promise.

export const native = (command, args = {}) =>
  window.webkit.messageHandlers.native.postMessage({ command, ...args });

export const fetchJson = async (url) => JSON.parse(await native('fetch', { url }));

export async function readStore(key) {
  try {
    return JSON.parse((await native('read', { key })) || 'null');
  } catch {
    return null;
  }
}

export const writeStore = (key, value) => native('write', { key, value: JSON.stringify(value) });
export const deleteStore = (key) => native('delete', { key });
