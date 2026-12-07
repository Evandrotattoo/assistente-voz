// Real-time jitter-buffered 24kHz -> native sampleRate PCM AudioWorklet player
class PcmPlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.inputRate = 24000;
    this.ratio = this.inputRate / sampleRate; // e.g. 0.5 at 48kHz

    // 90 seconds circular ring buffer at 24kHz so long spoken replies never drop/skip audio
    this.capacity = 24000 * 90;
    this.ring = new Float32Array(this.capacity);
    this.readPos = 0; // fractional read index in 24kHz samples
    this.writePos = 0;
    this.buffered = 0;

    // Pre-buffer ~60ms (1440 samples @ 24kHz) for snappy low-latency playback without stutter
    this.prebufferSamples = Math.round(this.inputRate * 0.06);
    this.playing = false;
    this.fadeOutSamples = 0;
    this.lastSample = 0;
    this.speakingReported = false;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'push' && msg.samples) {
        const samples = new Float32Array(msg.samples);
        const n = samples.length;
        // If ring would overflow, advance readPos to drop oldest
        if (this.buffered + n >= this.capacity - 4) {
          const drop = this.buffered + n - (this.capacity - 4);
          this.readPos = (this.readPos + drop) % this.capacity;
          this.buffered = Math.max(0, this.buffered - drop);
        }
        for (let i = 0; i < n; i++) {
          this.ring[this.writePos] = samples[i];
          this.writePos = (this.writePos + 1) % this.capacity;
        }
        this.buffered += n;

        if (!this.playing && this.buffered >= this.prebufferSamples) {
          this.playing = true;
          this.fadeOutSamples = 0;
          if (!this.speakingReported) {
            this.speakingReported = true;
            this.port.postMessage({ type: 'state', speaking: true });
          }
        }
      } else if (msg.type === 'flush') {
        // Turn complete: play remaining buffered audio even if shorter than prebuffer
        if (!this.playing && this.buffered > 0) {
          this.playing = true;
          if (!this.speakingReported) {
            this.speakingReported = true;
            this.port.postMessage({ type: 'state', speaking: true });
          }
        }
      } else if (msg.type === 'clear') {
        // Click-free fast fade-out on barge-in / stop
        this.fadeOutSamples = Math.round(sampleRate * 0.008);
        this.buffered = 0;
        this.readPos = this.writePos;
        this.playing = false;
        if (this.speakingReported) {
          this.speakingReported = false;
          this.port.postMessage({ type: 'state', speaking: false });
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;
    const frames = out.length;

    if (this.fadeOutSamples > 0) {
      for (let i = 0; i < frames; i++) {
        if (this.fadeOutSamples > 0) {
          const gain = this.fadeOutSamples / Math.round(sampleRate * 0.008);
          out[i] = this.lastSample * gain;
          this.fadeOutSamples--;
        } else {
          out[i] = 0;
        }
      }
      if (this.fadeOutSamples === 0) this.lastSample = 0;
      return true;
    }

    if (!this.playing || this.buffered < 2) {
      out.fill(0);
      if (this.playing && this.buffered < 2) {
        this.playing = false;
        this.buffered = 0;
        this.readPos = this.writePos;
        this.lastSample = 0;
        if (this.speakingReported) {
          this.speakingReported = false;
          this.port.postMessage({ type: 'state', speaking: false });
        }
      }
      return true;
    }

    const cap = this.capacity;
    for (let i = 0; i < frames; i++) {
      if (this.buffered < 2) {
        // Gentle tail to zero to avoid end-of-chunk click
        this.lastSample *= 0.85;
        out[i] = this.lastSample;
        continue;
      }

      const idx0 = Math.floor(this.readPos) % cap;
      const idx1 = (idx0 + 1) % cap;
      const frac = this.readPos - Math.floor(this.readPos);

      const s = this.ring[idx0] + (this.ring[idx1] - this.ring[idx0]) * frac;
      out[i] = s;
      this.lastSample = s;

      const prevFloor = Math.floor(this.readPos);
      this.readPos += this.ratio;
      const consumed = Math.floor(this.readPos) - prevFloor;
      if (this.readPos >= cap) this.readPos -= cap;
      if (consumed > 0) {
        this.buffered = Math.max(0, this.buffered - consumed);
      }
    }

    return true;
  }
}

registerProcessor('pcm-playback-processor', PcmPlaybackProcessor);
