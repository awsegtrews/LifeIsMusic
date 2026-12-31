// A tiny event bus, so modules can react to each other without importing each other.
const listeners = {};

export const on = (name, listener) => (listeners[name] ??= []).push(listener);
export const emit = (name, detail) => listeners[name]?.forEach((listener) => listener(detail));
