const worker = new Worker('/js/timing/worker.js', { type: 'module' });
const waiting = new Map();
let lastId = 0;

worker.onmessage = ({ data: { id, result, error } }) => {
  const { resolve, reject } = waiting.get(id);
  waiting.delete(id);
  if (error) reject(Error(error));
  else resolve(result);
};

export const timing = (task, args) =>
  new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    worker.postMessage({ id: lastId, task, args });
  });
