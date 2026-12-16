import 'server-only';
const hub = globalThis as typeof globalThis & { steelOrderUpdates?: Set<() => void> };
const listeners = (hub.steelOrderUpdates ??= new Set());
export function notifyOrderUpdates() {
  for (const send of listeners) send();
}
export function streamOrders(signal: AbortSignal) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  return new Response(
    new ReadableStream({
      start(controller) {
        const send = () => controller.enqueue(encoder.encode('data: reload\n\n'));
        const keepAlive = setInterval(() => controller.enqueue(encoder.encode(': ping\n\n')), 15000);
        const stop = () => {
          cleanup();
          controller.close();
        };
        const expiry = setTimeout(stop, 240000);
        cleanup = () => {
          clearInterval(keepAlive);
          clearTimeout(expiry);
          listeners.delete(send);
          signal.removeEventListener('abort', stop);
        };
        listeners.add(send);
        signal.addEventListener('abort', stop, { once: true });
        controller.enqueue(encoder.encode('retry: 3000\n\n'));
        if (signal.aborted) stop();
      },
      cancel() {
        cleanup();
      },
    }),
    {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'private, no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    },
  );
}
