// Thin WebSocket client with an outbound queue.
export class Net {
  constructor() {
    this.handlers = new Map();
    this.queue = [];
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws.addEventListener('open', () => {
      for (const msg of this.queue) this.ws.send(msg);
      this.queue.length = 0;
    });
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const fn = this.handlers.get(msg.t);
      if (fn) fn(msg);
    });
    this.ws.addEventListener('close', () => this.handlers.get('close')?.());
  }

  on(type, fn) {
    this.handlers.set(type, fn);
    return this;
  }

  send(obj) {
    const data = JSON.stringify(obj);
    if (this.ws.readyState === 1) this.ws.send(data);
    else this.queue.push(data);
  }
}
