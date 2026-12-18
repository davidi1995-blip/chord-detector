/* זיהוי אקורדים: ספקטרום -> כרומה -> התאמה לתבניות -> החלקה */
(function (root) {
  'use strict';
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const TYPES = [
    { s: '', iv: [0, 4, 7], w: [1, 0.9, 0.85], pen: 0 },
    { s: 'm', iv: [0, 3, 7], w: [1, 0.9, 0.85], pen: 0 },
    { s: '7', iv: [0, 4, 7, 10], w: [1, 0.9, 0.85, 0.75], pen: 0.07 },
    { s: 'm7', iv: [0, 3, 7, 10], w: [1, 0.9, 0.85, 0.75], pen: 0.07 }
  ];
  const SR = 11025, N = 4096, HOP = 1024;
  const MIDI_LO = 40, MIDI_HI = 88, BASS_HI = 57;

  // תבניות עם הרמוניות (עוצמה 0.6^(h-1))
  const CHORDS = [];
  for (let t = 0; t < TYPES.length; t++) for (let r = 0; r < 12; r++) {
    const v = new Float64Array(12);
    TYPES[t].iv.forEach((iv, i) => {
      const n = (r + iv) % 12, w = TYPES[t].w[i];
      [[0, 1], [0, 0.6], [7, 0.36], [0, 0.216], [4, 0.13], [7, 0.078]].forEach(([d, a]) => { v[(n + d) % 12] += w * a; });
    });
    let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s);
    for (let i = 0; i < 12; i++) v[i] /= s;
    CHORDS.push({ root: r, type: t, name: NAMES[r] + TYPES[t].s, tpl: v, pen: TYPES[t].pen });
  }
  const NC = CHORDS.length; // + מצב "אין אקורד" באינדקס NC

  // FFT
  const rev = new Uint32Array(N), cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2), win = new Float64Array(N);
  for (let i = 0, b = Math.log2(N); i < N; i++) { let x = i, y = 0; for (let j = 0; j < b; j++) { y = (y << 1) | (x & 1); x >>= 1; } rev[i] = y; }
  for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = -Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const re = new Float64Array(N), im = new Float64Array(N);
  function mags(x, off) {
    for (let i = 0; i < N; i++) { const v = (x[off + i] || 0) * win[i]; re[rev[i]] = v; im[rev[i]] = 0; }
    for (let size = 2; size <= N; size <<= 1) {
      const h = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let j = 0; j < h; j++) {
        const k = j * step, a = i + j, b = a + h;
        const tr = re[b] * cosT[k] - im[b] * sinT[k], ti = re[b] * sinT[k] + im[b] * cosT[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    const m = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) m[i] = Math.hypot(re[i], im[i]);
    return m;
  }

  // מיפוי סל תדר -> צליל (משקל משולש סביב חצי טון)
  const binMap = [];
  for (let k = 1; k < N / 2; k++) {
    const f = k * SR / N, p = 12 * Math.log2(f / 440) + 69;
    if (p < MIDI_LO - 0.5 || p > MIDI_HI + 0.5) continue;
    const n = Math.round(p), w = Math.max(0, 1 - Math.abs(p - n) * 2.2);
    if (w > 0) binMap.push([k, n, w]);
  }

  // פריים אחד -> {chroma, bass, energy}
  function frameFeatures(x, off) {
    const m = mags(x, off);
    const P = new Float64Array(MIDI_HI + 1);
    for (const [k, n, w] of binMap) P[n] += w * m[k] * m[k];
    let e = 0;
    for (let n = MIDI_LO; n <= MIDI_HI; n++) { P[n] = Math.sqrt(P[n]); e += P[n]; }
    // הלבנה: הורדת ממוצע מקומי (מנקה רעש ותופים)
    const Q = new Float64Array(MIDI_HI + 1);
    for (let n = MIDI_LO; n <= MIDI_HI; n++) {
      let s = 0, c = 0;
      for (let d = -6; d <= 6; d++) { const q = n + d; if (q >= MIDI_LO && q <= MIDI_HI) { s += P[q]; c++; } }
      Q[n] = Math.max(0, P[n] - 0.9 * s / c);
    }
    const ch = new Float64Array(12), bass = new Float64Array(12);
    for (let n = MIDI_LO; n <= MIDI_HI; n++) { ch[n % 12] += Q[n]; if (n <= BASS_HI) bass[n % 12] += Q[n]; }
    return { ch, bass, e };
  }

  // ניקוד לכל אקורד מתוך מאפייני פריים
  function scoreFrame(F) {
    const c = new Float64Array(12); let mx = 0;
    for (let i = 0; i < 12; i++) { c[i] = Math.log(1 + 20 * F.ch[i]); }
    let s = 0; for (const x of c) s += x * x; s = Math.sqrt(s) || 1;
    for (let i = 0; i < 12; i++) c[i] /= s;
    for (const x of F.bass) if (x > mx) mx = x;
    const out = new Float64Array(NC);
    for (let j = 0; j < NC; j++) {
      const t = CHORDS[j].tpl; let d = 0;
      for (let i = 0; i < 12; i++) d += c[i] * t[i];
      const b = mx > 0 ? F.bass[CHORDS[j].root] / mx : 0;
      out[j] = d + 0.12 * b - CHORDS[j].pen;
    }
    return out;
  }

  // ניתוח קובץ שלם (מונו, SR) עם Viterbi
  function features(x) {
    const frames = [];
    for (let off = 0; off + N <= x.length + N / 2; off += HOP) frames.push(frameFeatures(x, off));
    return frames;
  }
  // גרסה שלא תוקעת את המסך: מחשבת בחלקים ומדווחת התקדמות
  async function analyzeAsync(x, opts, onProgress) {
    const frames = [], total = Math.max(1, Math.floor((x.length + N / 2 - N) / HOP) + 1);
    for (let off = 0; off + N <= x.length + N / 2; off += HOP) {
      frames.push(frameFeatures(x, off));
      if (frames.length % 150 === 0) { if (onProgress) onProgress(frames.length / total); await new Promise(r => setTimeout(r, 0)); }
    }
    const res = decode(frames, opts); res.frames = frames; return res;
  }
  function analyze(x, opts) { return decode(features(x), opts); }
  function decode(frames, opts) {
    opts = opts || {};
    const simple = !!opts.simple, beta = opts.beta || 25, sw = opts.switchPenalty || 6;
    if (!frames.length) return { segments: [], hop: HOP / SR };
    const es = frames.map(f => f.e).slice().sort((a, b) => a - b);
    const ref = es[Math.floor(es.length * 0.9)] || 1;
    const allowed = []; for (let j = 0; j < NC; j++) allowed.push(!simple || CHORDS[j].type < 2);
    const S = NC + 1, T = frames.length;
    const back = new Int16Array(T * S);
    let prev = new Float64Array(S), cur = new Float64Array(S);
    const em = new Float64Array(S);
    for (let t = 0; t < T; t++) {
      const sc = scoreFrame(frames[t]);
      const loud = frames[t].e / ref;
      for (let j = 0; j < NC; j++) em[j] = allowed[j] ? beta * sc[j] : -1e9;
      em[NC] = beta * (loud < 0.06 ? 1.2 : loud < 0.15 ? 0.7 : 0.3);
      if (t === 0) { for (let j = 0; j < S; j++) cur[j] = em[j]; }
      else {
        let bi = 0; for (let j = 1; j < S; j++) if (prev[j] > prev[bi]) bi = j;
        for (let j = 0; j < S; j++) {
          const stay = prev[j], jump = prev[bi] - sw;
          if (stay >= jump) { cur[j] = stay + em[j]; back[t * S + j] = j; } else { cur[j] = jump + em[j]; back[t * S + j] = bi; }
        }
      }
      const tmp = prev; prev = cur; cur = tmp;
    }
    let st = 0; for (let j = 1; j < S; j++) if (prev[j] > prev[st]) st = j;
    const path = new Int16Array(T);
    for (let t = T - 1; t >= 0; t--) { path[t] = st; if (t > 0) st = back[t * S + st]; }
    const hop = HOP / SR, segs = [];
    for (let t = 0; t < T; t++) {
      const id = path[t];
      if (segs.length && segs[segs.length - 1].id === id) segs[segs.length - 1].end = (t + 1) * hop;
      else segs.push({ id, start: t * hop, end: (t + 1) * hop });
    }
    // האמצע של החלון הוא הזמן האמיתי
    const shift = N / 2 / SR - hop / 2;
    segs.forEach(s => { s.start = Math.max(0, s.start + shift); s.end += shift; });
    return { segments: segs.map(s => ({ start: s.start, end: s.end, root: s.id === NC ? -1 : CHORDS[s.id].root, type: s.id === NC ? -1 : CHORDS[s.id].type })), path, hop };
  }

  // מצב חי: מקבל חלון של N דגימות ב-SR ומחזיר ניקודים
  function liveScores(x, simple) {
    const F = frameFeatures(x, 0), sc = scoreFrame(F);
    if (simple) for (let j = 0; j < NC; j++) if (CHORDS[j].type >= 2) sc[j] = -9;
    return { scores: sc, energy: F.e };
  }

  // מחליק למצב חי: ממוצע נע + השהיה לפני החלפה
  function LiveTracker() { this.avg = null; this.cur = -1; this.cand = -1; this.cnt = 0; this.eRef = 0; }
  LiveTracker.prototype.push = function (x, simple) {
    const r = liveScores(x, simple);
    this.eRef = Math.max(r.energy, this.eRef * 0.995);
    if (r.energy < this.eRef * 0.08 || r.energy < 1e-3) { this.cnt = 0; return { id: this.cur, quiet: true }; }
    if (!this.avg) this.avg = Float64Array.from(r.scores);
    else for (let j = 0; j < NC; j++) this.avg[j] = 0.55 * this.avg[j] + 0.45 * r.scores[j];
    let b = 0; for (let j = 1; j < NC; j++) if (this.avg[j] > this.avg[b]) b = j;
    if (this.cur < 0) { this.cur = b; return { id: b, changed: true }; }
    if (b !== this.cur && this.avg[b] > this.avg[this.cur] + 0.015) {
      if (b === this.cand) this.cnt++; else { this.cand = b; this.cnt = 1; }
      if (this.cnt >= 2) { this.cur = b; this.cnt = 0; return { id: b, changed: true }; }
    } else this.cnt = 0;
    return { id: this.cur };
  };

  function chordName(root, type, transpose) {
    if (root < 0) return '—';
    const r = ((root + (transpose || 0)) % 12 + 12) % 12;
    return NAMES[r] + TYPES[type].s;
  }

  const api = { SR, N, HOP, NAMES, TYPES, CHORDS, analyze, analyzeAsync, decode, liveScores, LiveTracker, chordName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Chords = api;
})(typeof self !== 'undefined' ? self : this);
