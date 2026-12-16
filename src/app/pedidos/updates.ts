const channel = 'brsteel-order-events';
export function signalOrders() {
  if (typeof BroadcastChannel !== 'undefined') {
    const b = new BroadcastChannel(channel);
    b.postMessage('reload');
    b.close();
  }
  window.dispatchEvent(new Event(channel));
}
export function subscribeOrders(cb: () => void) {
  const b = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channel);
  if (b) b.onmessage = cb;
  window.addEventListener(channel, cb);
  return () => {
    b?.close();
    window.removeEventListener(channel, cb);
  };
}
