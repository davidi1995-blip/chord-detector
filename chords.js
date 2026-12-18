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
  function makeBinMap(tune) {
    const bm = [];
    for (let k = 1; k < N / 2; k++) {
      const f = k * SR / N, p = 12 * Math.log2(f / 440) + 69 - (tune || 0);
      if (p < MIDI_LO - 0.5 || p > MIDI_HI + 0.5) continue;
      const n = Math.round(p), w = Math.max(0, 1 - Math.abs(p - n) * 2.2);
      if (w > 0) bm.push([k, n, w]);
    }
    return bm;
  }
  let binMap = makeBinMap(0);
  // כיוון השיר: כמה הוא סוטה מ־A=440 (בחצאי טונים, בין ‎-0.5 ל־0.5), לפי שיאי הספקטרום
  function estimateTuning(x) {
    const total = Math.floor((x.length - N) / HOP); if (total < 4) return 0;
    const step = Math.max(1, Math.floor(total / 200));
    let cs = 0, sn = 0;
    for (let t = 0; t < total; t += step) {
      const m = mags(x, t * HOP);
      for (let k = 3; k < N / 2 - 1; k++) {
        const f = k * SR / N; if (f < 80 || f > 2000) continue;
        if (m[k] > m[k - 1] && m[k] >= m[k + 1]) {
          const a = m[k - 1], b = m[k], c = m[k + 1], d = 0.5 * (a - c) / (a - 2 * b + c || 1);
          const p = 12 * Math.log2((k + d) * SR / N / 440) + 69, w = b * b;
          const ang = 2 * Math.PI * (p - Math.round(p)); cs += w * Math.cos(ang); sn += w * Math.sin(ang);
        }
      }
    }
    return Math.atan2(sn, cs) / (2 * Math.PI);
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
    opts = opts || {};
    const tune = opts.tune === false ? 0 : estimateTuning(x); binMap = makeBinMap(tune);
    const frames = [], total = Math.max(1, Math.floor((x.length + N / 2 - N) / HOP) + 1);
    for (let off = 0; off + N <= x.length + N / 2; off += HOP) {
      frames.push(frameFeatures(x, off));
      if (frames.length % 150 === 0) { if (onProgress) onProgress(frames.length / total); await new Promise(r => setTimeout(r, 0)); }
    }
    binMap = makeBinMap(0);
    const res = decode(frames, opts); res.frames = frames; res.tune = tune; return res;
  }
  function analyze(x, opts) {
    opts = opts || {};
    const tune = opts.tune === false ? 0 : estimateTuning(x); binMap = makeBinMap(tune);
    const r = decode(features(x), opts); r.tune = tune; binMap = makeBinMap(0); return r;
  }
  function decode(frames, opts) {
    opts = opts || {};
    const simple = !!opts.simple, beta = opts.beta || 25, sw = opts.switchPenalty || 15;
    if (!frames.length) return { segments: [], hop: HOP / SR };
    const es = frames.map(f => f.e).slice().sort((a, b) => a - b);
    const ref = es[Math.floor(es.length * 0.9)] || 1;
    const allowed = []; for (let j = 0; j < NC; j++) allowed.push(!simple || CHORDS[j].type < 2);
    const S = NC + 1, T = frames.length;
    // החלקה בזמן: ממוצע הצלילים בחלון קצר סביב כל פריים (פחות רעש מתופים ומנגינה)
    const W = opts.win != null ? opts.win : 0;
    let fr = frames;
    if (W > 0) fr = frames.map((f, t) => {
      const ch = new Float64Array(12), bass = new Float64Array(12);
      for (let d = -W; d <= W; d++) { const g = frames[Math.min(T - 1, Math.max(0, t + d))], w = 1 - Math.abs(d) / (W + 1);
        for (let i = 0; i < 12; i++) { ch[i] += w * g.ch[i]; bass[i] += w * g.bass[i]; } }
      return { ch, bass, e: f.e };
    });
    // סולם השיר מכל הקובץ: בונוס קטן לאקורדים ששייכים לו
    const kb = opts.keyBonus != null ? opts.keyBonus : 0.08;
    let inKey = null;
    if (kb > 0) {
      const kc = new Float64Array(12);
      for (const f of frames) { let s = 0; for (let i = 0; i < 12; i++) s += f.ch[i]; if (s > 0) for (let i = 0; i < 12; i++) kc[i] += f.ch[i] / s; }
      let best = -2, bk = 0, bm = false;
      for (let k = 0; k < 12; k++) { const c1 = corr(kc, KMAJ, k), c2 = corr(kc, KMIN, k); if (c1 > best) { best = c1; bk = k; bm = false; } if (c2 > best) { best = c2; bk = k; bm = true; } }
      inKey = diatonic(bk, bm);
    }
    // אקורדים ידועים של השיר (למשל מדף אקורדים): בונוס גדול להם, אחרי שמוצאים את ההזזה (קאפו/סולם) שמתאימה להקלטה
    let refSet = null, refShift = 0;
    if (opts.ref && opts.ref.length) {
      const ids = [];
      for (const c of opts.ref) {
        let t = c.type | 0; if (simple && t >= 2) t -= 2;
        ids.push([c.root, t]);
      }
      const scs = []; const stepT = Math.max(1, Math.floor(T / 400));
      for (let t = 0; t < T; t += stepT) scs.push(scoreFrame(fr[t]));
      let bestS = -1e18;
      for (let k = 0; k < 12; k++) {
        let tot = 0;
        for (const sc of scs) { let m = -9; for (const [r, ty] of ids) { const v = sc[ty * 12 + (r + k) % 12]; if (v > m) m = v; } tot += m; }
        if (tot > bestS + 1e-9) { bestS = tot; refShift = k; }
      }
      refSet = new Set(ids.map(([r, ty]) => ty * 12 + (r + refShift) % 12));
      inKey = null;
    }
    const rb = opts.refBonus != null ? opts.refBonus : 0.1;
    const back = new Int16Array(T * S);
    let prev = new Float64Array(S), cur = new Float64Array(S);
    const em = new Float64Array(S);
    for (let t = 0; t < T; t++) {
      const sc = scoreFrame(fr[t]);
      if (inKey) for (let j = 0; j < NC; j++) if (inKey.has(j)) sc[j] += kb;
      if (refSet) for (const j of refSet) sc[j] += rb;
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
    return { segments: segs.map(s => ({ start: s.start, end: s.end, root: s.id === NC ? -1 : CHORDS[s.id].root, type: s.id === NC ? -1 : CHORDS[s.id].type })), path, hop, refShift: refSet ? refShift : null };
  }

  // מצב חי: מקבל חלון של N דגימות ב-SR ומחזיר ניקודים
  function liveScores(x, simple) {
    const F = frameFeatures(x, 0), sc = scoreFrame(F);
    if (simple) for (let j = 0; j < NC; j++) if (CHORDS[j].type >= 2) sc[j] = -9;
    return { scores: sc, energy: F.e };
  }

  // מחליק למצב חי: ממצע את הצלילים לאורך כשנייה, מזהה את סולם השיר,
  // ומחליף אקורד רק כשהחדש יציב ומנצח בבירור
  const KMAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KMIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b, sh) {
    let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12;
    let n = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { const x = a[(i + sh) % 12] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
    return n / Math.sqrt(da * db || 1);
  }
  // אקורדים מהסולם: מז׳ור I ii iii IV V vi (+V7), מינור i III iv v V VI VII
  function diatonic(key, minor) {
    const set = new Set(), add = (iv, t) => set.add(t * 12 + (key + iv) % 12);
    if (!minor) { add(0, 0); add(2, 1); add(4, 1); add(5, 0); add(7, 0); add(9, 1); add(7, 2); add(2, 3); add(9, 3); add(4, 3); }
    else { add(0, 1); add(3, 0); add(5, 1); add(7, 1); add(7, 0); add(8, 0); add(10, 0); add(7, 2); add(0, 3); add(5, 3); }
    return set;
  }
  function LiveTracker(o) {
    o = o || {};
    this.a = o.smooth != null ? o.smooth : 0.65;     // ממוצע צלילים (~0.4 שנ׳)
    this.margin = o.margin != null ? o.margin : 0.04; // כמה החדש צריך לנצח
    this.hold = o.hold || 2;                          // כמה פריימים ברצף (~0.3 שנ׳)
    this.keyBonus = o.keyBonus != null ? o.keyBonus : 0.09;
    this.ch = null; this.bass = null; this.kc = new Float64Array(12); this.kn = 0;
    this.cur = -1; this.cand = -1; this.cnt = 0; this.eRef = 0; this.key = null;
  }
  LiveTracker.prototype.push = function (x, simple) {
    const F = frameFeatures(x, 0);
    this.eRef = Math.max(F.e, this.eRef * 0.995);
    if (F.e < this.eRef * 0.08 || F.e < 1e-3) { this.cnt = 0; return { id: this.cur, quiet: true }; }
    const a = this.a;
    if (!this.ch) { this.ch = Float64Array.from(F.ch); this.bass = Float64Array.from(F.bass); }
    else for (let i = 0; i < 12; i++) { this.ch[i] = a * this.ch[i] + (1 - a) * F.ch[i]; this.bass[i] = a * this.bass[i] + (1 - a) * F.bass[i]; }
    // סולם: מצטבר לאורך כ־15 שניות
    let s = 0; for (let i = 0; i < 12; i++) s += F.ch[i];
    if (s > 0) { for (let i = 0; i < 12; i++) this.kc[i] = 0.99 * this.kc[i] + F.ch[i] / s; this.kn++; }
    let bonus = null;
    if (this.keyBonus && this.kn >= 20) {
      let best = -2, bk = 0, bm = false;
      for (let k = 0; k < 12; k++) {
        const c1 = corr(this.kc, KMAJ, k), c2 = corr(this.kc, KMIN, k);
        if (c1 > best) { best = c1; bk = k; bm = false; }
        if (c2 > best) { best = c2; bk = k; bm = true; }
      }
      if (best > 0.6) { this.key = { root: bk, minor: bm }; bonus = diatonic(bk, bm); } else this.key = null;
    }
    const sc = scoreFrame({ ch: this.ch, bass: this.bass });
    for (let j = 0; j < NC; j++) {
      if (simple && CHORDS[j].type >= 2) sc[j] = -9;
      else if (bonus && bonus.has(j)) sc[j] += this.keyBonus;
    }
    let b = 0; for (let j = 1; j < NC; j++) if (sc[j] > sc[b]) b = j;
    if (this.cur < 0) {
      if (b === this.cand) this.cnt++; else { this.cand = b; this.cnt = 1; }
      if (this.cnt >= 2) { this.cur = b; this.cnt = 0; return { id: b, changed: true }; }
      return { id: -1 };
    }
    if (b !== this.cur && sc[b] > sc[this.cur] + this.margin) {
      if (b === this.cand) this.cnt++; else { this.cand = b; this.cnt = 1; }
      if (this.cnt >= this.hold) { this.cur = b; this.cnt = 0; return { id: b, changed: true }; }
    } else this.cnt = 0;
    return { id: this.cur };
  };

  function chordName(root, type, transpose) {
    if (root < 0) return '—';
    const r = ((root + (transpose || 0)) % 12 + 12) % 12;
    return NAMES[r] + TYPES[type].s;
  }

  // קורא רשימת אקורדים שהודבקה (Am F C G7 ...) ומחזיר שורש וסוג
  function parseChords(text) {
    const out = [], seen = new Set(), FL = { 'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11, 'H': 11 };
    const re = /(^|[^A-Za-z#])([A-H])([#b]?)((?:maj|min|m|dim|aug|sus|add)?\d{0,2}(?:sus\d|add\d+)?)(?:\/[A-H][#b]?)?(?![A-Za-z])/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      let r = FL[m[2]]; if (m[3] === '#') r = (r + 1) % 12; else if (m[3] === 'b') r = (r + 11) % 12;
      const q = m[4];
      let t;
      if (/^maj/.test(q)) t = 0; else if (/^(m|min)(?!aj)/.test(q)) t = /7/.test(q) ? 3 : 1;
      else if (/^dim/.test(q)) t = 1; else t = /^7|^9|^11|^13/.test(q) ? 2 : 0;
      const k = t * 12 + r; if (seen.has(k)) continue; seen.add(k); out.push({ root: r, type: t, name: NAMES[r] + TYPES[t].s });
    }
    return out;
  }
  const api = { parseChords, SR, N, HOP, NAMES, TYPES, CHORDS, analyze, analyzeAsync, decode, liveScores, LiveTracker, chordName, frameFeatures, scoreFrame };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Chords = api;
})(typeof self !== 'undefined' ? self : this);
