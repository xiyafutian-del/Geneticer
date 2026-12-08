// Thin WebSocket client with an outbound queue and lazy reconnect.
export class Net {
  constructor() {
    this.handlers = new Map();
    this.queue = [];
    this.ws = null;
    this.connect();
  }

  connect() {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    ws.addEventListener('open', () => {
      for (const msg of this.queue) ws.send(msg);
      this.queue.length = 0;
      this.handlers.get('open')?.();
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const fn = this.handlers.get(msg.t);
      if (fn) fn(msg);
    });
    ws.addEventListener('error', () => {});
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.queue.length = 0;
      this.handlers.get('close')?.();
    });
  }

  get open() {
    return !!this.ws && this.ws.readyState === 1;
  }

  on(type, fn) {
    this.handlers.set(type, fn);
    return this;
  }

  send(obj) {
    const data = JSON.stringify(obj);
    if (this.open) this.ws.send(data);
    else this.queue.push(data);
  }
}
