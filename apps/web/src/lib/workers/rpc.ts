// Request / reply over postMessage, matched by id. Workers never throw across the boundary: they
// reply with a Result. A worker that fails to load (offline, say, before a lazy worker was ever
// fetched) answers everything waiting with `failed()` and calls `onDead`, so the caller can start a
// new one next time.
export function rpc<Req extends object, Res>(worker: Worker, failed: () => Res, onDead: () => void) {
  let next = 0;
  const waiting = new Map<number, (r: Res) => void>();
  worker.onmessage = (e: MessageEvent<{ id: number; result: Res }>) => {
    waiting.get(e.data.id)?.(e.data.result);
    waiting.delete(e.data.id);
  };
  worker.onerror = () => {
    for (const resolve of waiting.values()) resolve(failed());
    waiting.clear();
    worker.terminate();
    onDead();
  };
  return (req: Req) =>
    new Promise<Res>((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      worker.postMessage({ ...req, id });
    });
}
