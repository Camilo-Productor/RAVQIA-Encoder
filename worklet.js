// Cola que entrega al mezclador el audio que llega de FFmpeg.
registerProcessor('entrada', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = []; this.pos = 0; this.size = 0; this.ready = false;
    this.port.onmessage = e => {
      this.q.push(e.data); this.size += e.data.length / 2;
      while (this.size > 22050 && this.q.length > 1) { this.size -= (this.q.shift().length - this.pos) / 2; this.pos = 0; }
    };
  }
  process(_in, [[l, r]]) {
    if (!this.ready && this.size < 4410) return true; // 0,1 s de reserva
    this.ready = true;
    for (let i = 0; i < l.length; i++) {
      const b = this.q[0];
      if (!b) { this.ready = false; break; }
      l[i] = b[this.pos] / 32768; r[i] = b[this.pos + 1] / 32768;
      this.pos += 2; this.size--;
      if (this.pos >= b.length) { this.q.shift(); this.pos = 0; }
    }
    return true;
  }
});
