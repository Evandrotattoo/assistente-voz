class MicPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    // 40ms chunks (640 samples @ 16kHz): sharp VAD, fast pre-send speaker gate, zero sluggishness
    this.chunkSize = 640;
    this.outBuffer = new Int16Array(this.chunkSize);
    this.outIndex = 0;
    this.ratio = sampleRate / this.targetRate;

    // 115Hz high-pass filter: strips PC fan hum, desk vibrations, subwoofer/speaker bass bleed
    const hpRc = 1 / (2 * Math.PI * 115);
    const dt = 1 / sampleRate;
    this.hpAlpha = hpRc / (hpRc + dt);
    this.hpPrevIn = 0;
    this.hpPrevOut = 0;

    // Gentle 3600Hz low-pass for speech-band energy measurement (separates human voice from hiss/clicks/cymbals)
    const lpRc = 1 / (2 * Math.PI * 3600);
    this.lpAlpha = dt / (lpRc + dt);
    this.lpPrev = 0;

    // Anti-aliasing boxcar accumulator for clean downsampling (e.g., 48kHz -> 16kHz)
    this.accSum = 0;
    this.accWeight = 0;

    // True chunk-wide RMS, speech-band RMS, peak & zero-crossing rate across the FULL 40ms frame
    this.chunkSumSq = 0;
    this.chunkBandSumSq = 0;
    this.chunkPeak = 0;
    this.chunkZcr = 0;
    this.prevOutSample = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const channel = input[0];
    const len = channel.length;
    const ratio = this.ratio;

    for (let i = 0; i < len; i++) {
      const raw = channel[i];
      // 1. High-pass filter (removes low-frequency rumble & subwoofer bleed < 115Hz)
      const hp = this.hpAlpha * (this.hpPrevOut + raw - this.hpPrevIn);
      this.hpPrevIn = raw;
      this.hpPrevOut = hp;

      // 2. Voice-band estimate (115Hz - 3600Hz)
      this.lpPrev = this.lpPrev + this.lpAlpha * (hp - this.lpPrev);
      const bandSample = this.lpPrev;

      // 3. Anti-aliased weighted accumulation down to 16kHz
      const remaining = ratio - this.accWeight;
      if (remaining > 1) {
        this.accSum += hp;
        this.accWeight += 1;
      } else {
        const sample = (this.accSum + hp * remaining) / ratio;
        this.accSum = hp * (1 - remaining);
        this.accWeight = 1 - remaining;

        const clamped = Math.max(-1, Math.min(1, sample));
        const abs = Math.abs(clamped);
        if (abs > this.chunkPeak) this.chunkPeak = abs;
        this.chunkSumSq += clamped * clamped;
        this.chunkBandSumSq += bandSample * bandSample;

        if ((clamped >= 0 && this.prevOutSample < 0) || (clamped < 0 && this.prevOutSample >= 0)) {
          this.chunkZcr++;
        }
        this.prevOutSample = clamped;

        this.outBuffer[this.outIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

        if (this.outIndex >= this.chunkSize) {
          const rms = Math.sqrt(this.chunkSumSq / this.chunkSize);
          const voiceBandRms = Math.sqrt(this.chunkBandSumSq / this.chunkSize);
          const zcr = this.chunkZcr / this.chunkSize;
          // Human speech in 16kHz PCM typically has ZCR between 0.015 and 0.32 and strong 115-3600Hz ratio
          const voiceBandRatio = rms > 1e-5 ? Math.min(1.5, voiceBandRms / rms) : 0;
          const isVoiceLike = voiceBandRatio >= 0.48 && zcr >= 0.01 && zcr <= 0.36;
          const peak = this.chunkPeak;
          const copy = new Int16Array(this.outBuffer);
          this.port.postMessage(
            { type: 'audio', pcm: copy.buffer, rms, voiceBandRms, voiceBandRatio, zcr, isVoiceLike, peak },
            [copy.buffer]
          );
          this.outIndex = 0;
          this.chunkSumSq = 0;
          this.chunkBandSumSq = 0;
          this.chunkPeak = 0;
          this.chunkZcr = 0;
        }
      }
    }

    return true;
  }
}

registerProcessor('mic-pcm-processor', MicPcmProcessor);
