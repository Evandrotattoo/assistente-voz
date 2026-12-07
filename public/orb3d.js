// 3D Organic Wireframe & Particle Halo Visualizer (Batched Canvas 2D, zero per-frame allocations)

const COLOR_BUCKETS = 10;
const LINE_TIERS = 3;
const HALO_TIERS = 2;
const PI2 = Math.PI * 2;

export class AuraOrb3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.time = 0;
    this.rotY = 0;
    this.rotX = 0.25;
    this.gazeTargetX = 0;
    this.gazeTargetY = 0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.lastPointerTs = 0;
    this.smoothEnergy = 0;
    this.targetEnergy = 0;
    this.mode = 'idle'; // 'idle' | 'connecting' | 'listening' | 'speaking' | 'muted' | 'translating'
    this.visionActive = false;
    this.visionPulse = 0;
    this.freqBands = new Float32Array(8);
    this.rafId = null;
    this.lastTs = 0;

    // Dense sculptural wireframe grid stored in flat typed arrays for cache locality
    this.latCount = 34;
    this.lonCount = 52;
    const rows = this.latCount + 1;
    const cols = this.lonCount;
    const gridTotal = rows * cols;
    this.gridTotal = gridTotal;

    this.baseX = new Float32Array(gridTotal);
    this.baseY = new Float32Array(gridTotal);
    this.baseZ = new Float32Array(gridTotal);
    this.baseTheta = new Float32Array(gridTotal);
    this.basePhi = new Float32Array(gridTotal);

    let idx = 0;
    for (let i = 0; i <= this.latCount; i++) {
      const theta = (i / this.latCount) * Math.PI;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      for (let j = 0; j < this.lonCount; j++) {
        const phi = (j / this.lonCount) * PI2;
        this.baseX[idx] = sinT * Math.cos(phi);
        this.baseY[idx] = cosT;
        this.baseZ[idx] = sinT * Math.sin(phi);
        this.baseTheta[idx] = theta;
        this.basePhi[idx] = phi;
        idx++;
      }
    }

    // Pre-allocated projection buffers (zero GC per frame)
    this.projSx = new Float32Array(gridTotal);
    this.projSy = new Float32Array(gridTotal);
    this.projZ = new Float32Array(gridTotal);
    this.projDisp = new Float32Array(gridTotal);

    // Outer floating particle halo stored in flat typed arrays
    this.haloCount = 380;
    this.haloX = new Float32Array(this.haloCount);
    this.haloY = new Float32Array(this.haloCount);
    this.haloZ = new Float32Array(this.haloCount);
    this.haloR = new Float32Array(this.haloCount);
    this.haloSize = new Float32Array(this.haloCount);
    this.haloPhase = new Float32Array(this.haloCount);
    this.haloSpeed = new Float32Array(this.haloCount);

    for (let i = 0; i < this.haloCount; i++) {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * PI2;
      const s = Math.sqrt(1 - u * u);
      this.haloX[i] = s * Math.cos(phi);
      this.haloY[i] = u;
      this.haloZ[i] = s * Math.sin(phi);
      this.haloR[i] = 1.04 + Math.random() * 0.34;
      this.haloSize[i] = 0.7 + Math.random() * 1.5;
      this.haloPhase[i] = Math.random() * PI2;
      this.haloSpeed[i] = 0.4 + Math.random() * 1.1;
    }

    // Pre-allocated batch buckets (reduces ~4,300 draw calls/frame to ~60 draw calls/frame)
    const maxSegs = (this.latCount - 1) * this.lonCount + this.latCount * this.lonCount;
    const segBucketsCount = COLOR_BUCKETS * LINE_TIERS;
    this._segBuckets = Array.from({ length: segBucketsCount }, () => new Float32Array(maxSegs * 4));
    this._segCounts = new Int32Array(segBucketsCount);

    const haloBucketsCount = COLOR_BUCKETS * HALO_TIERS;
    this._haloBuckets = Array.from({ length: haloBucketsCount }, () => new Float32Array(this.haloCount * 3));
    this._haloCounts = new Int32Array(haloBucketsCount);

    this._nodeBuckets = Array.from({ length: COLOR_BUCKETS }, () => new Float32Array(600 * 3));
    this._nodeCounts = new Int32Array(COLOR_BUCKETS);

    // Reusable RGB scratch array
    this._rgb = [0, 0, 0];

    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    // 3D Cursor Gaze (inspired by Brahma-Echo): orb subtly tilts toward cursor with zero per-frame allocations
    this._onPointerMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - (rect.left + rect.width * 0.5)) / (Math.max(rect.width, 260) * 0.75));
      const ny = ((e.clientY - (rect.top + rect.height * 0.5)) / (Math.max(rect.height, 260) * 0.75));
      this.gazeTargetX = Math.max(-1, Math.min(1, nx));
      this.gazeTargetY = Math.max(-1, Math.min(1, ny));
      this.lastPointerTs = performance.now();
    };
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas);
    }
    this.start();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 360));
    const h = Math.max(240, Math.round(rect.height || 360));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.width = w;
    this.height = h;
    this.dpr = dpr;
  }

  setState({ mode, energy = 0, freqBands = null, visionActive = undefined }) {
    if (mode) this.mode = mode;
    if (typeof visionActive === 'boolean') this.visionActive = visionActive;
    this.targetEnergy = Math.max(0, Math.min(1, energy));
    if (freqBands && freqBands.length >= 8) {
      for (let i = 0; i < 8; i++) {
        this.freqBands[i] += (freqBands[i] - this.freqBands[i]) * 0.35;
      }
    } else {
      for (let i = 0; i < 8; i++) {
        this.freqBands[i] *= 0.9;
      }
    }
  }

  triggerVisionPulse() {
    this.visionPulse = 1.0;
  }

  // Smooth Electric Blue -> Indigo/Violet -> Hot Magenta gradient (writes into reusable _rgb)
  sampleColor(g, boost = 0) {
    const t = g < 0 ? 0 : g > 1 ? 1 : g;
    const out = this._rgb;

    if (this.mode === 'muted') {
      const v = 100 + t * 50;
      out[0] = Math.round(v * 0.7);
      out[1] = Math.round(v * 0.75);
      out[2] = Math.round(v * 0.95);
      return out;
    }

    let r, gr, b;
    if (this.mode === 'translating') {
      if (t < 0.5) {
        const k = t * 2;
        r = 16 + k * 24;
        gr = 235 - k * 15;
        b = 175 + k * 65;
      } else {
        const k = (t - 0.5) * 2;
        r = 40 + k * 215;
        gr = 220 - k * 25;
        b = 240 - k * 180;
      }
      out[0] = Math.min(255, Math.round(r + boost * 55));
      out[1] = Math.min(255, Math.round(gr + boost * 55));
      out[2] = Math.min(255, Math.round(b + boost * 40));
      return out;
    }

    if (t < 0.35) {
      const k = t / 0.35;
      r = k * 66;
      gr = 195 - k * 90;
      b = 255;
    } else if (t < 0.7) {
      const k = (t - 0.35) / 0.35;
      r = 66 + k * 124;
      gr = 105 - k * 55;
      b = 255;
    } else {
      const k = (t - 0.7) / 0.3;
      r = 190 + k * 65;
      gr = 50 - k * 10;
      b = 255 - k * 42;
    }

    if (this.mode === 'listening') {
      gr = Math.min(255, gr + 28 * (1 - t) + boost * 35);
    }

    out[0] = Math.min(255, Math.round(r + boost * 70));
    out[1] = Math.min(255, Math.round(gr + boost * 65));
    out[2] = Math.min(255, Math.round(b + boost * 40));
    return out;
  }

  start() {
    if (this.rafId) return;
    this.lastTs = performance.now();
    const loop = (now) => {
      this.rafId = requestAnimationFrame(loop);
      if (document.hidden) {
        this.lastTs = now;
        return;
      }
      const elapsedMs = now - this.lastTs;
      const isCalmState =
        this.smoothEnergy < 0.03 &&
        this.visionPulse < 0.05 &&
        this.mode !== 'speaking' &&
        this.mode !== 'connecting';
      // ~20 FPS when calm, ~45 FPS when active (keeps main thread wide open for low-latency audio!)
      if (elapsedMs < (isCalmState ? 50 : 22)) return;
      const dt = Math.min(0.05, elapsedMs / 1000);
      this.lastTs = now;
      this.render(dt);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  render(dt) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const isTransparent = document.body.classList.contains('desktop-overlay');
    const minDim = Math.min(w, h);
    const baseR = minDim * (isTransparent ? 0.215 : 0.235);
    const maxSafeR = minDim * 0.465;

    // Smooth energy & time progression
    const energyLerp = this.targetEnergy > this.smoothEnergy ? 0.22 : 0.08;
    this.smoothEnergy += (this.targetEnergy - this.smoothEnergy) * energyLerp;
    const energy = this.smoothEnergy;

    const speedMult =
      this.mode === 'speaking'
        ? 1.75 + energy * 1.4
        : this.mode === 'listening'
          ? 1.15 + energy * 1.1
          : this.mode === 'connecting'
            ? 2.0
            : 0.75;

    this.time += dt * speedMult;
    if (this.lastPointerTs && performance.now() - this.lastPointerTs > 3500) {
      this.gazeTargetX = 0;
      this.gazeTargetY = 0;
    }
    const gazeLerp = Math.min(1, dt * 5.5);
    this.gazeX += (this.gazeTargetX - this.gazeX) * gazeLerp;
    this.gazeY += (this.gazeTargetY - this.gazeY) * gazeLerp;
    this.rotY += dt * (0.22 + energy * 0.38);
    this.rotX = 0.28 + Math.sin(this.time * 0.42) * 0.14 + this.gazeY * 0.32;
    const effectiveRotY = this.rotY + this.gazeX * 0.42;
    if (this.visionPulse > 0) {
      this.visionPulse = Math.max(0, this.visionPulse - dt * 1.9);
    }

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 1. Ambient directional neon aura
    ctx.globalCompositeOperation = 'lighter';

    const glowStrength = (isTransparent ? 0.19 : 0.24) + energy * 0.22;
    const maxGlowR = minDim * 0.38;
    const blueGlow = ctx.createRadialGradient(
      cx - baseR * 0.28,
      cy - baseR * 0.18,
      baseR * 0.05,
      cx - baseR * 0.18,
      cy - baseR * 0.1,
      maxGlowR
    );
    blueGlow.addColorStop(0, `rgba(0, 175, 255, ${(glowStrength * 1.15).toFixed(3)})`);
    blueGlow.addColorStop(0.55, `rgba(50, 90, 255, ${(glowStrength * 0.35).toFixed(3)})`);
    blueGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = blueGlow;
    ctx.fillRect(0, 0, w, h);

    const pinkGlow = ctx.createRadialGradient(
      cx + baseR * 0.28,
      cy + baseR * 0.2,
      baseR * 0.05,
      cx + baseR * 0.18,
      cy + baseR * 0.12,
      maxGlowR
    );
    pinkGlow.addColorStop(0, `rgba(255, 35, 210, ${(glowStrength * 1.25).toFixed(3)})`);
    pinkGlow.addColorStop(0.55, `rgba(160, 45, 255, ${(glowStrength * 0.36).toFixed(3)})`);
    pinkGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = pinkGlow;
    ctx.fillRect(0, 0, w, h);

    const cosY = Math.cos(effectiveRotY);
    const sinY = Math.sin(effectiveRotY);
    const cosX = Math.cos(this.rotX);
    const sinX = Math.sin(this.rotX);
    const fov = baseR * 4.6;
    const invBaseR20 = 1 / (baseR * 2.0);
    const invBaseR22 = 1 / (baseR * 2.2);
    const invBaseR23 = 1 / (baseR * 2.3);
    const invBaseR115 = 1 / (baseR * 1.15);

    // 2. Outer floating particle halo (batched into 20 fill calls)
    const t = this.time;
    const haloPulse = 1 + energy * 0.11;
    const haloCounts = this._haloCounts;
    const haloBuckets = this._haloBuckets;
    haloCounts.fill(0);

    const hX = this.haloX;
    const hY = this.haloY;
    const hZ = this.haloZ;
    const hR = this.haloR;
    const hSize = this.haloSize;
    const hPhase = this.haloPhase;
    const hSpeed = this.haloSpeed;

    for (let i = 0; i < this.haloCount; i++) {
      const pr = baseR * hR[i] * haloPulse * (1 + Math.sin(t * hSpeed[i] + hPhase[i]) * 0.04);
      const px = hX[i] * pr;
      const py = hY[i] * pr;
      const pz = hZ[i] * pr;

      const x1 = px * cosY - pz * sinY;
      const z1 = px * sinY + pz * cosY;
      const y2 = py * cosX - z1 * sinX;
      const z2 = py * sinX + z1 * cosX;
      const scale = fov / (fov + z2);
      let dx = x1 * scale;
      let dy = y2 * scale;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxSafeR * maxSafeR) {
        const k = maxSafeR / Math.sqrt(distSq);
        dx *= k;
        dy *= k;
      }
      const sx = cx + dx;
      const sy = cy + dy;

      const g = ((sx - cx) * invBaseR22 + (sy - cy) * invBaseR22) * 0.65 + 0.5;
      let cIdx = (g * COLOR_BUCKETS) | 0;
      if (cIdx < 0) cIdx = 0;
      else if (cIdx >= COLOR_BUCKETS) cIdx = COLOR_BUCKETS - 1;
      const tier = z2 < 0 ? 1 : 0;
      const bIdx = cIdx * HALO_TIERS + tier;
      const off = haloCounts[bIdx];
      const arr = haloBuckets[bIdx];
      arr[off] = sx;
      arr[off + 1] = sy;
      arr[off + 2] = hSize[i] * scale;
      haloCounts[bIdx] = off + 3;
    }

    const haloAlphaBoost = 0.65 + energy * 0.45;
    for (let c = 0; c < COLOR_BUCKETS; c++) {
      const gMid = (c + 0.5) / COLOR_BUCKETS;
      const rgb = this.sampleColor(gMid, 0.2);
      for (let tier = 0; tier < HALO_TIERS; tier++) {
        const bIdx = c * HALO_TIERS + tier;
        const len = haloCounts[bIdx];
        if (len === 0) continue;
        const alpha = Math.min(0.92, (tier === 1 ? 0.66 : 0.24) * haloAlphaBoost);
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(2)})`;
        ctx.beginPath();
        const arr = haloBuckets[bIdx];
        for (let k = 0; k < len; k += 3) {
          const sx = arr[k];
          const sy = arr[k + 1];
          const rad = arr[k + 2];
          ctx.moveTo(sx + rad, sy);
          ctx.arc(sx, sy, rad, 0, PI2);
        }
        ctx.fill();
      }
    }

    // 3. Compute displaced 3D mesh vertices into flat projection buffers
    const amp = 0.145 + energy * 0.22;
    const band0 = 0.52 + (this.freqBands[1] || 0) * 0.6;
    const band1 = 0.34 + (this.freqBands[3] || 0) * 0.55;
    const band2 = 0.14 + (this.freqBands[5] || 0) * 0.45;

    const bX = this.baseX;
    const bY = this.baseY;
    const bZ = this.baseZ;
    const bTheta = this.baseTheta;
    const bPhi = this.basePhi;
    const pSx = this.projSx;
    const pSy = this.projSy;
    const pZ = this.projZ;
    const pDisp = this.projDisp;
    const maxSafeRSq = maxSafeR * maxSafeR;

    for (let idx = 0; idx < this.gridTotal; idx++) {
      const bx = bX[idx];
      const by = bY[idx];
      const bz = bZ[idx];
      const w1 = Math.sin(bx * 3.4 + t * 1.1) * Math.cos(by * 3.2 - t * 0.9);
      const w2 = Math.sin(by * 4.8 + bz * 4.4 + t * 1.55) * band0;
      const w3 = Math.cos(bz * 5.6 - bx * 4.9 - t * 1.3) * band1;
      const w4 = Math.sin(bPhi[idx] * 5 + bTheta[idx] * 4 + t * 2.0) * band2;
      const rawDisp = (w1 + w2 + w3 + w4) * amp;
      const disp = Math.tanh(rawDisp / 0.56) * 0.52;
      const r = baseR * (1 + disp);

      const px = bx * r;
      const py = by * r;
      const pz = bz * r;
      const x1 = px * cosY - pz * sinY;
      const z1 = px * sinY + pz * cosY;
      const y2 = py * cosX - z1 * sinX;
      const z2 = py * sinX + z1 * cosX;
      const scale = fov / (fov + z2);
      let dx = x1 * scale;
      let dy = y2 * scale;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxSafeRSq) {
        const k = maxSafeR / Math.sqrt(distSq);
        dx *= k;
        dy *= k;
      }
      pSx[idx] = cx + dx;
      pSy[idx] = cy + dy;
      pZ[idx] = z2;
      pDisp[idx] = disp;
    }

    // 4. Batch wireframe mesh segments into 30 color×intensity buckets
    const segCounts = this._segCounts;
    const segBuckets = this._segBuckets;
    segCounts.fill(0);

    const cols = this.lonCount;
    const pushSeg = (ia, ib) => {
      const ax = pSx[ia];
      const ay = pSy[ia];
      const bx = pSx[ib];
      const by = pSy[ib];
      const avgZ = (pZ[ia] + pZ[ib]) * 0.5;
      let depth = 0.54 - avgZ * invBaseR23;
      if (depth < 0.08) depth = 0.08;
      else if (depth > 1) depth = 1;

      const mx = (ax + bx) * 0.5 - cx;
      const my = (ay + by) * 0.5 - cy;
      const distNorm = Math.sqrt(mx * mx + my * my) * invBaseR115;
      const crest = Math.max(0, (pDisp[ia] + pDisp[ib]) * 1.9);
      const edgeGlow = Math.min(1.2, distNorm) * Math.min(1.2, distNorm) * 0.45;
      const score = depth * (0.28 + edgeGlow + crest * 0.75 + energy * 0.25);

      const tier = score > 0.62 ? 2 : score > 0.34 ? 1 : 0;
      const g = (mx * invBaseR20 + my * invBaseR20) * 0.65 + 0.5;
      let cIdx = (g * COLOR_BUCKETS) | 0;
      if (cIdx < 0) cIdx = 0;
      else if (cIdx >= COLOR_BUCKETS) cIdx = COLOR_BUCKETS - 1;

      const bIdx = cIdx * LINE_TIERS + tier;
      const off = segCounts[bIdx];
      const arr = segBuckets[bIdx];
      arr[off] = ax;
      arr[off + 1] = ay;
      arr[off + 2] = bx;
      arr[off + 3] = by;
      segCounts[bIdx] = off + 4;
    };

    // Latitude rings
    for (let i = 1; i < this.latCount; i++) {
      const rowOff = i * cols;
      for (let j = 0; j < cols; j++) {
        pushSeg(rowOff + j, rowOff + (j + 1 === cols ? 0 : j + 1));
      }
    }

    // Longitude meridians
    for (let i = 0; i < this.latCount; i++) {
      const rowOff = i * cols;
      const nextRowOff = rowOff + cols;
      for (let j = 0; j < cols; j++) {
        pushSeg(rowOff + j, nextRowOff + j);
      }
    }

    const tierAlphas = [0.22, 0.50, Math.min(0.95, 0.80 + energy * 0.15)];
    const tierBoosts = [0.05, 0.35, 0.85];
    ctx.lineWidth = 0.85;

    for (let c = 0; c < COLOR_BUCKETS; c++) {
      const gMid = (c + 0.5) / COLOR_BUCKETS;
      for (let tier = 0; tier < LINE_TIERS; tier++) {
        const bIdx = c * LINE_TIERS + tier;
        const len = segCounts[bIdx];
        if (len === 0) continue;
        const rgb = this.sampleColor(gMid, tierBoosts[tier]);
        ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${tierAlphas[tier].toFixed(2)})`;
        ctx.beginPath();
        const arr = segBuckets[bIdx];
        for (let k = 0; k < len; k += 4) {
          ctx.moveTo(arr[k], arr[k + 1]);
          ctx.lineTo(arr[k + 2], arr[k + 3]);
        }
        ctx.stroke();
      }
    }

    // 5. Sparkling luminous nodes on front-hemisphere intersections (batched into 10 fill calls)
    const nodeCounts = this._nodeCounts;
    const nodeBuckets = this._nodeBuckets;
    nodeCounts.fill(0);
    const zLimit = baseR * 0.35;

    for (let i = 2; i < this.latCount - 1; i += 2) {
      const rowOff = i * cols;
      for (let j = 0; j < cols; j += 2) {
        const idx = rowOff + j;
        if (pZ[idx] > zLimit) continue;
        const sx = pSx[idx];
        const sy = pSy[idx];
        const crest = Math.max(0, pDisp[idx] * 2.5);
        const g = ((sx - cx) * invBaseR20 + (sy - cy) * invBaseR20) * 0.65 + 0.5;
        let cIdx = (g * COLOR_BUCKETS) | 0;
        if (cIdx < 0) cIdx = 0;
        else if (cIdx >= COLOR_BUCKETS) cIdx = COLOR_BUCKETS - 1;
        const off = nodeCounts[cIdx];
        const arr = nodeBuckets[cIdx];
        arr[off] = sx;
        arr[off + 1] = sy;
        arr[off + 2] = 1.05 + crest * 0.8;
        nodeCounts[cIdx] = off + 3;
      }
    }

    const nodeAlpha = Math.min(0.95, 0.48 + energy * 0.32).toFixed(2);
    for (let c = 0; c < COLOR_BUCKETS; c++) {
      const len = nodeCounts[c];
      if (len === 0) continue;
      const gMid = (c + 0.5) / COLOR_BUCKETS;
      const rgb = this.sampleColor(gMid, 0.55);
      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${nodeAlpha})`;
      ctx.beginPath();
      const arr = nodeBuckets[c];
      for (let k = 0; k < len; k += 3) {
        const sx = arr[k];
        const sy = arr[k + 1];
        const rad = arr[k + 2];
        ctx.moveTo(sx + rad, sy);
        ctx.arc(sx, sy, rad, 0, PI2);
      }
      ctx.fill();
    }

    // 6. Optical Iris / Live Vision Ring when Eyes are open
    if (this.visionActive) {
      const pulse = this.visionPulse;
      const irisR = baseR * (0.42 + pulse * 0.06);
      const outerScanR = Math.min(maxSafeR * 0.92, baseR * (1.32 + pulse * 0.08));

      const pupilGlow = ctx.createRadialGradient(cx, cy, irisR * 0.08, cx, cy, irisR * 1.4);
      pupilGlow.addColorStop(0, `rgba(110, 255, 228, ${(0.34 + pulse * 0.38).toFixed(3)})`);
      pupilGlow.addColorStop(0.55, `rgba(16, 224, 200, ${(0.14 + pulse * 0.16).toFixed(3)})`);
      pupilGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = pupilGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, irisR * 1.4, 0, PI2);
      ctx.fill();

      ctx.lineWidth = 1.35 + pulse * 0.9;
      ctx.strokeStyle = `rgba(56, 248, 215, ${(0.45 + pulse * 0.45).toFixed(3)})`;
      for (let k = 0; k < 3; k++) {
        const startA = this.time * 0.85 + (k * PI2) / 3;
        ctx.beginPath();
        ctx.arc(cx, cy, irisR, startA, startA + Math.PI * 0.38);
        ctx.stroke();
      }

      ctx.lineWidth = 1.1;
      ctx.strokeStyle = `rgba(34, 211, 238, ${(0.28 + pulse * 0.35).toFixed(3)})`;
      for (let k = 0; k < 4; k++) {
        const startA = -this.time * 0.45 + (k * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, outerScanR, startA, startA + 0.32);
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}
