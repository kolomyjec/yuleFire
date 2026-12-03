/* ==========================================================================
   Essential Elements — shared suite kit                         ee-suite.js
   (c) 2026 Dr. Bill Kolomyjec. All rights reserved.

   Every piece in the suite calls EE.init({...}) and gets the same:
     • Cmd/Ctrl-I control panel (display, tuning, export)
     • Gallery mode (no cursor, no UI, input ignored, screen kept awake,
       self-recovery) and Interactive mode
     • Settings that persist on this machine, plus a shareable settings link
     • Seeded randomness (EE.random) and a controlled clock, so any frame
       can be reproduced exactly by the render tool (tools/render.mjs)
     • Still export at social / gallery sizes (Cmd/Ctrl-P or the panel)
     • Artist's settings: the artist's own tuning, kept in a small file beside
       the piece (artist/<file>.artist.js), used as the defaults on any computer
       and optionally locked behind the artist's password (see below)

   URL parameters (override saved settings):
     ?mode=gallery|interactive  &seed=123  &rotate=0|90|270  &refresh=hours
     &p.<param>=<value>   (any tuning parameter)
     &render=1            (render-tool mode: no loop, no UI; driven externally)

   Artist's settings
     Factory defaults (in each piece) < the artist's settings (artist file)
     < what was last tuned on this computer < a settings link.
     While the artist's settings are locked, the last two are ignored for the
     tuning and the seed: the piece always shows the artist's settings, and the
     tuning controls are read-only until unlocked with the artist's password.
     The password is never stored: only a salted SHA-256 fingerprint of it.
     This is a "keep honest" lock against accidental or casual changes; anyone
     with a text editor can still change the files themselves.
   ========================================================================== */
(function () {
  'use strict';

  const SIZES = [
    { id: 'screen',    label: 'Current screen',            w: 0,    h: 0    },
    { id: 'story',     label: 'Story / Reel · 1080×1920',  w: 1080, h: 1920 },
    { id: 'portrait',  label: 'Feed portrait · 1080×1350', w: 1080, h: 1350 },
    { id: 'square',    label: 'Square · 1080×1080',        w: 1080, h: 1080 },
    { id: 'landscape', label: 'Landscape HD · 1920×1080',  w: 1920, h: 1080 },
    { id: 'og',        label: 'Link preview · 1200×630',   w: 1200, h: 630  },
    { id: '4k-land',   label: 'Gallery 4K · 3840×2160',    w: 3840, h: 2160 },
    { id: '4k-port',   label: 'Gallery 4K portrait · 2160×3840', w: 2160, h: 3840 },
  ];

  // ---------------------------------------------------------------- helpers
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const el = (tag, attrs = {}, html) => {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    if (html != null) e.innerHTML = html;
    return e;
  };
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const MOD = isMac ? '⌘' : 'Ctrl';

  // ------------------------------------------------------------------ state
  const EE = {
    version: '1.1',
    mode: 'gallery',
    interactive: false,
    rendering: false,
    paused: false,
    seed: 1,
    rotate: 0,
    refresh: 0,
    p: {},            // live tuning values — pieces read EE.p.<key>
    time: 0,          // seconds of simulated time since start
    width: 0, height: 0, aspect: 1, orientation: 'landscape',
    random: Math.random,
  };
  window.EE = EE;

  let O = null;       // options passed to init
  let stage, canvasHost, panel, toastEl, hintEl;
  // the same credit and edition for every work in the suite
  const SUITE_CREDIT = 'Made in collaboration with Claude, by Anthropic.';
  const SUITE_EDITION = "Artist's proof (AP)";
  let defaults = {};
  let storeKey = '';

  // ------------------------------------------------------ artist's settings
  const ARTIST_SALT = 'EssentialElements|artist|2026|';
  const ARTIST_HASH = '1b6045e1dd7ebf0694dbee1fb56cf4e82fd5972b5e64a0a63a26eee7619c6d56';
  const UNLOCK_KEY = 'EE:artist-unlocked';
  let ARTIST = null;   // { piece, saved, locked, seed, p:{} } from artist/<file>.artist.js
  /** Called by a piece's artist file (loaded before the piece's own script). */
  EE.artistSettings = function (a) { ARTIST = a || null; };
  const unlocked = () => { try { return sessionStorage.getItem(UNLOCK_KEY) === ARTIST_HASH; } catch (e) { return false; } };
  const isLocked = () => !!(ARTIST && ARTIST.locked && !unlocked());
  EE.artist = () => ({ present: !!ARTIST, locked: isLocked(), saved: ARTIST && ARTIST.saved });

  // SHA-256 (plain JS, so it works from file:// in any browser)
  function sha256hex(str) {
    const K = [], H0 = [];
    const isPrime = x => { for (let i = 2; i * i <= x; i++) if (x % i === 0) return false; return true; };
    for (let n = 2, c = 0; c < 64; n++) if (isPrime(n)) {
      if (c < 8) H0[c] = (Math.pow(n, 1 / 2) % 1) * 4294967296 | 0;
      K[c++] = (Math.pow(n, 1 / 3) % 1) * 4294967296 | 0;
    }
    const ror = (x, n) => (x >>> n) | (x << (32 - n));
    const bytes = new TextEncoder().encode(str), l = bytes.length;
    const total = ((l + 8) >> 6) + 1 << 4, w = new Array(total).fill(0);
    for (let i = 0; i < l; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    w[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
    w[total - 1] = l * 8;
    let H = H0.slice();
    for (let j = 0; j < total; j += 16) {
      const W = w.slice(j, j + 16);
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        if (i >= 16) {
          const x = W[i - 15], y = W[i - 2];
          W[i] = (W[i - 16] + (ror(x, 7) ^ ror(x, 18) ^ (x >>> 3)) + W[i - 7] + (ror(y, 17) ^ ror(y, 19) ^ (y >>> 10))) | 0;
        }
        const t1 = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H = [a, b, c, d, e, f, g, h].map((v, i) => (v + H[i]) | 0);
    }
    return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }


  function readURL() {
    const q = new URLSearchParams(location.search);
    const r = { p: {} };
    if (q.has('mode')) r.mode = q.get('mode') === 'interactive' ? 'interactive' : 'gallery';
    if (q.has('seed')) r.seed = parseInt(q.get('seed'), 10) >>> 0;
    if (q.has('rotate')) r.rotate = [0, 90, 270].includes(+q.get('rotate')) ? +q.get('rotate') : 0;
    if (q.has('refresh')) r.refresh = +q.get('refresh') || 0;
    if (q.has('t0')) r.t0 = +q.get('t0') || 0;
    q.forEach((v, k) => { if (k.startsWith('p.')) r.p[k.slice(2)] = v; });
    r.render = q.get('render') === '1';
    r.has = [...q.keys()].some(k => k !== 'render' && k !== 't0');
    return r;
  }

  function coerce(def, v) {
    if (def.type === 'toggle') return v === true || v === 'true' || v === '1' || v === 1;
    if (def.type === 'select') return String(v);
    const n = parseFloat(v);
    return isFinite(n) ? clamp(n, def.min, def.max) : def.value;
  }

  function loadState() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}'); } catch (e) {}
    const url = readURL();
    if (ARTIST && ARTIST.piece && ARTIST.piece !== O.file) { console.warn(`Artist's settings are for ${ARTIST.piece}, not ${O.file}: ignored`); ARTIST = null; }
    // URL wins when present; otherwise what was last tuned on this machine.
    const src = url.has ? url : saved;
    // Locked: tuning and seed come from the artist's settings (the render tool may still pass its own).
    const lock = isLocked() && !url.render;
    const tsrc = lock ? {} : src, tsaved = lock ? {} : saved;
    EE.mode = src.mode || saved.mode || O.defaultMode || 'gallery';
    const seed0 = ARTIST && ARTIST.seed != null ? ARTIST.seed : O.seed != null ? O.seed : 1;
    EE.seed = (tsrc.seed != null ? tsrc.seed : tsaved.seed != null ? tsaved.seed : seed0) >>> 0;
    EE.rotate = src.rotate != null ? src.rotate : (saved.rotate || 0);
    EE.refresh = src.refresh != null ? src.refresh : (saved.refresh || 0);
    for (const d of O.params) {
      if (d.type === 'action') continue;
      const base = ARTIST && ARTIST.p && ARTIST.p[d.key] != null ? coerce(d, ARTIST.p[d.key]) : d.value;
      defaults[d.key] = base;
      const raw = tsrc.p && tsrc.p[d.key] != null ? tsrc.p[d.key]
                : tsaved.p && tsaved.p[d.key] != null ? tsaved.p[d.key] : base;
      EE.p[d.key] = coerce(d, raw);
    }
    if (url.render) { EE.rendering = true; EE.mode = 'gallery'; EE.rotate = 0; }
    EE.t0 = url.t0 || 0;
    EE.interactive = EE.mode === 'interactive';
  }

  function saveState() {
    if (EE.rendering) return;
    try { localStorage.setItem(storeKey, JSON.stringify(stateObj())); } catch (e) {}
    // If the piece was opened from a settings link, keep the address bar in step
    // so a reload (or gallery self-recovery) comes back to the current settings.
    if (location.search) history.replaceState(null, '', location.pathname + '?' + settingsQuery());
  }
  function stateObj() {
    return { mode: EE.mode, seed: EE.seed, rotate: EE.rotate, refresh: EE.refresh, p: { ...EE.p } };
  }
  function settingsQuery(extra = {}) {
    const q = new URLSearchParams();
    q.set('mode', EE.mode); q.set('seed', EE.seed);
    if (EE.rotate) q.set('rotate', EE.rotate);
    if (EE.refresh) q.set('refresh', EE.refresh);
    for (const d of O.params) {
      if (d.type === 'action') continue;
      const v = EE.p[d.key];
      if (ARTIST || v !== d.value) q.set('p.' + d.key, d.type === 'toggle' ? (v ? 1 : 0) : v);
    }
    for (const k in extra) q.set(k, extra[k]);
    return q.toString();
  }
  EE.settingsQuery = settingsQuery;

  // ------------------------------------------------------------------- CSS
  function injectCSS() {
    const a = O.accent || '#9fd3ff', g = O.ground || '#05070a';
    const css = `
    :root{--ee-accent:${a};--ee-ground:${g};--ee-paper:#ece6da;--ee-muted:#948d82;--ee-line:rgba(236,230,218,.18);
      --ee-serif:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;
      --ee-mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;color-scheme:dark}
    html,body{margin:0;height:100%;overflow:hidden;background:var(--ee-ground)}
    #ee-stage{position:fixed;left:0;top:0;transform-origin:0 0;overflow:hidden;touch-action:none}
    #ee-stage canvas{display:block;width:100%!important;height:100%!important}
    body.ee-gallery, body.ee-gallery *{cursor:none!important}
    body.ee-gallery.ee-panel-open, body.ee-gallery.ee-panel-open *{cursor:auto!important}
    body.ee-idle #ee-stage{cursor:none}
    .ee-panel{position:fixed;inset:0;display:grid;place-items:center;padding:16px;pointer-events:none;z-index:50;font-family:var(--ee-mono);color:var(--ee-paper)}
    .ee-panel[hidden]{display:none}
    .ee-card{pointer-events:auto;position:relative;width:min(460px,100%);max-height:calc(100% - 32px);overflow:auto;box-sizing:border-box;
      background:rgba(8,10,14,.84);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);
      border:1px solid var(--ee-line);border-radius:4px;padding:24px 26px 18px;box-shadow:0 30px 80px rgba(0,0,0,.55);animation:ee-rise .3s ease-out}
    @keyframes ee-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
    .ee-kicker{font-size:10.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--ee-accent);margin:0 0 6px}
    .ee-card h1{font-family:var(--ee-serif);font-weight:400;font-size:38px;line-height:1.02;margin:0;letter-spacing:-.01em}
    .ee-sub{margin:8px 0 4px;font-size:11px;letter-spacing:.06em;color:var(--ee-muted)}
    .ee-sec{margin-top:18px}
    .ee-sec h2{font-size:10px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:var(--ee-muted);margin:0 0 4px}
    .ee-row{display:grid;grid-template-columns:1fr auto;align-items:center;gap:12px;padding:7px 0;border-top:1px solid rgba(236,230,218,.08);font-size:12px}
    .ee-row:last-child{border-bottom:1px solid rgba(236,230,218,.08)}
    .ee-row label{color:var(--ee-paper)}
    .ee-row .ee-ctl{display:flex;align-items:center;gap:8px}
    .ee-row output{min-width:44px;text-align:right;color:var(--ee-muted);font-size:11px}
    .ee-card input[type=range]{width:130px;accent-color:var(--ee-accent)}
    .ee-card input[type=number],.ee-card select{font:inherit;font-size:11px;color:var(--ee-paper);background:rgba(236,230,218,.05);
      border:1px solid var(--ee-line);border-radius:2px;padding:4px 6px}
    .ee-card input[type=number]{width:96px}
    .ee-btn{font:inherit;font-size:10.5px;letter-spacing:.07em;text-transform:uppercase;color:var(--ee-paper);background:transparent;
      border:1px solid var(--ee-line);padding:5px 10px;border-radius:2px;cursor:pointer;white-space:nowrap}
    .ee-btn:hover{border-color:var(--ee-accent);color:var(--ee-accent)}
    .ee-btn[aria-pressed=true]{border-color:var(--ee-accent);color:var(--ee-accent);background:rgba(255,255,255,.04)}
    .ee-seg{display:flex}.ee-seg .ee-btn{border-radius:0;margin-left:-1px}.ee-seg .ee-btn:first-child{border-radius:2px 0 0 2px;margin-left:0}.ee-seg .ee-btn:last-child{border-radius:0 2px 2px 0}
    .ee-card :focus-visible{outline:2px solid var(--ee-accent);outline-offset:2px}
    .ee-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
    .ee-card [disabled]{opacity:.38;cursor:not-allowed}
    .ee-card input[type=password]{font:inherit;font-size:11px;color:var(--ee-paper);background:rgba(236,230,218,.05);border:1px solid var(--ee-line);border-radius:4px;padding:4px 6px;width:120px}
    .ee-card input.ee-bad{border-color:#e07a6d;animation:ee-shake .3s}
    @keyframes ee-shake{25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
    .ee-keys{font-size:11.5px;color:var(--ee-muted);line-height:1.9;margin-top:4px}
    .ee-card kbd{font-family:var(--ee-mono);font-size:10.5px;padding:2px 6px;border:1px solid var(--ee-line);border-bottom-width:2px;border-radius:3px;color:var(--ee-paper);margin-right:6px}
    .ee-note{font-size:10.5px;color:var(--ee-muted);line-height:1.6;margin:6px 0 0}
    .ee-card footer{margin-top:16px;font-size:10px;line-height:1.7;letter-spacing:.04em;color:var(--ee-muted)}
    .ee-close{position:absolute;top:10px;right:10px;width:30px;height:30px;border:0;background:transparent;color:var(--ee-muted);font-size:20px;cursor:pointer}
    .ee-close:hover{color:var(--ee-accent)}
    .ee-toast{position:fixed;left:50%;bottom:28px;transform:translate(-50%,6px);opacity:0;pointer-events:none;z-index:60;
      font:11px var(--ee-mono);letter-spacing:.1em;text-transform:uppercase;color:var(--ee-paper);background:rgba(8,10,14,.72);
      border:1px solid var(--ee-line);padding:7px 14px;border-radius:2px;transition:opacity .35s,transform .35s}
    .ee-toast.show{opacity:1;transform:translate(-50%,0)}
    .ee-hint{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);font:11px var(--ee-mono);letter-spacing:.08em;color:var(--ee-muted);
      transition:opacity 1.5s;pointer-events:none;white-space:nowrap;z-index:40}
    .ee-hint.gone{opacity:0}
    .ee-hint kbd{font-family:var(--ee-mono);font-size:10.5px;padding:2px 6px;border:1px solid var(--ee-line);border-bottom-width:2px;border-radius:3px;color:var(--ee-paper)}
    body.ee-render .ee-panel,body.ee-render .ee-toast,body.ee-render .ee-hint,body.ee-render .ee-overlay{display:none!important}
    body.ee-gallery .ee-overlay{display:none!important}
    `;
    document.head.appendChild(el('style', {}, css));
  }

  // ----------------------------------------------------------------- stage
  function layoutStage() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const rot = EE.rotate;
    const w = rot ? vh : vw, h = rot ? vw : vh;
    stage.style.width = w + 'px'; stage.style.height = h + 'px';
    stage.style.transform = rot === 90 ? `translate(${vw}px,0) rotate(90deg)`
                          : rot === 270 ? `translate(0,${vh}px) rotate(270deg)` : 'none';
    setSize(w, h);
  }
  function setSize(w, h) {
    EE.width = w; EE.height = h; EE.aspect = w / h;
    EE.orientation = EE.aspect >= 1 ? 'landscape' : 'portrait';
    O.resize && O.resize(w, h, EE);
  }
  /** Blend factor for framing: 0 at 16:9 landscape (or wider), 1 at 9:16 portrait (or taller). */
  EE.portraitness = function (aspect = EE.aspect) {
    const L = Math.log(16 / 9), P = Math.log(9 / 16);
    return clamp((Math.log(aspect) - L) / (P - L), 0, 1);
  };
  EE.mix = (a, b, t) => a + (b - a) * t;

  // ------------------------------------------------------------------ loop
  let last = 0, rafId = 0;
  function frame(now) {
    rafId = requestAnimationFrame(frame);
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
    last = now;
    if (!EE.paused) { EE.time += dt; O.update(dt, EE.time); }
    O.render();
  }

  // Hooks used by tools/render.mjs
  const renderAPI = {
    setSize(w, h) { stage.style.width = w + 'px'; stage.style.height = h + 'px'; setSize(w, h); },
    advance(seconds, fps = 30) {           // simulate without drawing (warm-up)
      const dt = 1 / fps, n = Math.round(seconds * fps);
      for (let i = 0; i < n; i++) { EE.time += dt; O.update(dt, EE.time); }
    },
    step(fps = 30) { const dt = 1 / fps; EE.time += dt; O.update(dt, EE.time); O.render(); },
    draw() { O.render(); },
    capture(type = 'image/png', q = 0.95, redraw = true) { if (redraw) O.render(); return O.canvas().toDataURL(type, q); },
    info() { return { id: O.id, file: O.file, title: O.title, seed: EE.seed, p: { ...EE.p } }; },
  };

  // ---------------------------------------------------------------- export
  function exportStill(sizeId) {
    const s = SIZES.find(x => x.id === sizeId) || SIZES[0];
    const w = s.w || EE.width, h = s.h || EE.height;
    const ow = EE.width, oh = EE.height;
    EE.exporting = true; setSize(w, h);
    O.render();
    const url = O.canvas().toDataURL('image/png');
    EE.exporting = false; setSize(ow, oh);
    O.render();
    const a = el('a', { href: url, download: `${O.file}_${w}x${h}_seed${EE.seed}.png` });
    document.body.appendChild(a); a.click(); a.remove();
    toast(`Saved still · ${w}×${h}`);
  }
  EE.exportStill = exportStill;

  // ------------------------------------------------------------------ panel
  let toastT;
  function toast(msg) {
    if (!toastEl || EE.rendering) return;
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 1500);
  }
  EE.toast = toast;

  function segmented(options, current, onPick) {
    const wrap = el('div', { class: 'ee-seg' });
    const btns = options.map(([val, label]) => {
      const b = el('button', { class: 'ee-btn', type: 'button', 'aria-pressed': String(val === current) }, label);
      b.addEventListener('click', () => { btns.forEach(x => x.setAttribute('aria-pressed', String(x === b))); onPick(val); });
      wrap.appendChild(b); return b;
    });
    return wrap;
  }
  function row(label, ctl) {
    const r = el('div', { class: 'ee-row' });
    r.appendChild(el('label', {}, label));
    const c = el('div', { class: 'ee-ctl' }); c.appendChild(ctl); r.appendChild(c);
    return r;
  }

  const ctlRefs = {};
  function paramControl(d) {
    const frag = document.createDocumentFragment();
    if (d.type === 'action') {
      frag.appendChild(el('button', { class: 'ee-btn', type: 'button', onclick: () => d.action() }, d.button || d.label));
    } else if (d.type === 'toggle') {
      const b = el('button', { class: 'ee-btn', type: 'button', 'aria-pressed': String(!!EE.p[d.key]) }, EE.p[d.key] ? 'On' : 'Off');
      b.addEventListener('click', () => setParam(d, !EE.p[d.key]));
      ctlRefs[d.key] = () => { b.setAttribute('aria-pressed', String(!!EE.p[d.key])); b.textContent = EE.p[d.key] ? 'On' : 'Off'; };
      frag.appendChild(b);
    } else if (d.type === 'select') {
      const s = el('select');
      d.options.forEach(([v, l]) => { const o = el('option', { value: v }, l); if (String(EE.p[d.key]) === String(v)) o.selected = true; s.appendChild(o); });
      s.addEventListener('change', () => setParam(d, s.value));
      ctlRefs[d.key] = () => { s.value = EE.p[d.key]; };
      frag.appendChild(s);
    } else {
      const wrap = el('span', { class: 'ee-ctl' });
      const i = el('input', { type: 'range', min: d.min, max: d.max, step: d.step || (d.max - d.min) / 100, value: EE.p[d.key] });
      const o = el('output', {}, fmt(d, EE.p[d.key]));
      i.addEventListener('input', () => { setParam(d, parseFloat(i.value), true); o.textContent = fmt(d, EE.p[d.key]); });
      i.addEventListener('change', () => { if (d.reload) reloadSoon(); });
      ctlRefs[d.key] = () => { i.value = EE.p[d.key]; o.textContent = fmt(d, EE.p[d.key]); };
      wrap.append(i, o); frag.appendChild(wrap);
    }
    return frag;
  }
  function fmt(d, v) {
    if (d.fmt) return d.fmt(v);
    const st = d.step || 0.01; const dec = st >= 1 ? 0 : st >= 0.1 ? 1 : st >= 0.01 ? 2 : 3;
    return (+v).toFixed(dec) + (d.unit || '');
  }
  function setParam(d, v, fromSlider) {
    EE.p[d.key] = coerce(d, v);
    if (!fromSlider && ctlRefs[d.key]) ctlRefs[d.key]();
    O.onParam && O.onParam(d.key, EE.p[d.key], EE);
    saveState();
    if (d.reload && !fromSlider) reloadSoon();
  }
  /** Change a tuning value from the piece (e.g. a keyboard shortcut); the panel follows. */
  EE.set = function (key, v) { const d = O.params.find(x => x.key === key); if (d) setParam(d, v); return EE.p[key]; };
  EE.param = key => O.params.find(x => x.key === key);
  /** Change the seed in place (for pieces that can rebuild without reloading). */
  EE.setSeed = function (v) {
    EE.seed = v >>> 0; saveState();
    const inp = panel && panel.querySelector('input[type=number]'); if (inp) inp.value = EE.seed;
    return EE.seed;
  };
  let reloadT;
  function reloadSoon() {
    saveState(); toast('Rebuilding…');
    clearTimeout(reloadT);
    reloadT = setTimeout(() => { location.href = location.pathname + '?' + settingsQuery() + '&panel=1'; }, 500);
  }

  function buildPanel() {
    panel = el('div', { class: 'ee-panel', role: 'dialog', 'aria-label': O.title + ' controls', hidden: '' });
    const card = el('div', { class: 'ee-card' });
    card.appendChild(el('button', { class: 'ee-close', type: 'button', 'aria-label': 'Close', onclick: () => togglePanel(false) }, '×'));
    card.appendChild(el('p', { class: 'ee-kicker' }, `Essential Elements · ${O.element}`));
    card.appendChild(el('h1', {}, O.name));
    if (O.subtitle) card.appendChild(el('p', { class: 'ee-sub' }, O.subtitle));

    // Display
    const disp = el('div', { class: 'ee-sec' }); disp.appendChild(el('h2', {}, 'Display'));
    disp.appendChild(row('Mode', segmented([['gallery', 'Gallery'], ['interactive', 'Interactive']], EE.mode, setMode)));
    disp.appendChild(row('Screen rotation', segmented([[0, '0°'], [90, '90°'], [270, '270°']], EE.rotate, v => { EE.rotate = v; layoutStage(); saveState(); toast(v ? `Rotated ${v}°` : 'No rotation'); })));
    const seedIn = el('input', { type: 'number', min: 0, step: 1, value: EE.seed });
    const seedWrap = el('span', { class: 'ee-ctl ee-seed' });
    seedWrap.append(seedIn, el('button', { class: 'ee-btn', type: 'button', title: 'New random seed', onclick: () => { seedIn.value = (Math.random() * 1e6) | 0; applySeed(); } }, 'New'));
    seedIn.addEventListener('change', applySeed);
    function applySeed() { EE.seed = (parseInt(seedIn.value, 10) || 0) >>> 0; reloadSoon(); }
    disp.appendChild(row('Seed', seedWrap));
    const ref = el('select');
    [[0, 'Off'], [6, 'Every 6 h'], [12, 'Every 12 h'], [24, 'Every 24 h']].forEach(([v, l]) => { const o = el('option', { value: v }, l); if (+EE.refresh === v) o.selected = true; ref.appendChild(o); });
    ref.addEventListener('change', () => { EE.refresh = +ref.value; saveState(); toast('Saved'); });
    disp.appendChild(row('Gallery auto-refresh', ref));
    disp.appendChild(row('Fullscreen', el('button', { class: 'ee-btn', type: 'button', onclick: toggleFullscreen }, 'Toggle')));
    card.appendChild(disp);

    // Tuning
    if (O.params.length) {
      let sec = null, group = null;
      for (const d of O.params) {
        if (!sec || d.group !== group) {
          group = d.group;
          sec = el('div', { class: 'ee-sec ee-tune' }); sec.appendChild(el('h2', {}, group || 'Tuning'));
          card.appendChild(sec);
        }
        sec.appendChild(row(d.label, paramControl(d)));
      }
    }

    // Interaction
    const keys = el('div', { class: 'ee-sec' }); keys.appendChild(el('h2', {}, 'Interaction'));
    const lines = [`<div><kbd>${MOD} I</kbd>this panel</div>`, `<div><kbd>${MOD} P</kbd>save still</div>`];
    if (O.interactionNote) lines.push(`<div>${O.interactionNote}</div>`);
    (O.keys || []).filter(k => k.label).forEach(k => lines.push(`<div><kbd>${k.label}</kbd>${k.desc}</div>`));
    lines.push(`<div><kbd>Space</kbd>pause</div><div><kbd>F</kbd>fullscreen</div>`);
    keys.appendChild(el('div', { class: 'ee-keys' }, lines.join('')));
    keys.appendChild(el('p', { class: 'ee-note' }, 'In Gallery mode only the panel shortcut works; everything else is ignored.'));
    card.appendChild(keys);

    card.appendChild(artistSection());

    // Export & settings
    const ex = el('div', { class: 'ee-sec' }); ex.appendChild(el('h2', {}, 'Export & settings'));
    const sz = el('select'); SIZES.forEach(s => sz.appendChild(el('option', { value: s.id }, s.label)));
    const exWrap = el('span', { class: 'ee-ctl' });
    exWrap.append(sz, el('button', { class: 'ee-btn', type: 'button', onclick: () => exportStill(sz.value) }, 'Save'));
    ex.appendChild(row('Still image', exWrap));
    const acts = el('div', { class: 'ee-actions' });
    acts.append(
      el('button', { class: 'ee-btn', type: 'button', onclick: copyLink }, 'Copy settings link'),
      el('button', { class: 'ee-btn', type: 'button', onclick: downloadSettings }, 'Download settings'),
    );
    if (!isLocked()) acts.append(el('button', { class: 'ee-btn', type: 'button', onclick: resetAll }, ARTIST ? "Reset to artist's settings" : 'Reset to defaults'));
    ex.appendChild(acts);
    ex.appendChild(el('p', { class: 'ee-note' }, isLocked()
      ? "The artist's settings are locked, so tuning changes are not kept. The link and file still record what is showing."
      : 'Settings save automatically on this computer. Use the link (or downloaded file) to open the piece elsewhere — or to render video — with exactly these settings.'));
    card.appendChild(ex);

    card.appendChild(el('footer', {}, `<p>${O.title} · ${O.year || ''} · ${O.edition || SUITE_EDITION}</p><p>© ${O.year || 2026} ${O.artist || 'Dr. Bill Kolomyjec'}. All rights reserved.</p><p>${O.credit || SUITE_CREDIT}</p>`));
    panel.appendChild(card);
    document.body.appendChild(panel);
    if (isLocked()) {
      // read-only: every tuning control and the seed; display, export and the unlock field stay live
      card.querySelectorAll('.ee-sec.ee-tune input, .ee-sec.ee-tune select, .ee-sec.ee-tune button, .ee-seed input, .ee-seed button')
        .forEach(c => { c.disabled = true; c.title = "Locked: the artist's settings"; });
    }
  }

  function artistSection() {
    const sec = el('div', { class: 'ee-sec ee-artist' }); sec.appendChild(el('h2', {}, "Artist's settings"));
    const when = ARTIST && ARTIST.saved ? new Date(ARTIST.saved).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    if (isLocked()) {
      sec.appendChild(el('p', { class: 'ee-note' }, `🔒 Showing the artist's settings${when ? ` (saved ${when})` : ''}. Tuning is locked.`));
      const pw = el('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password', 'aria-label': 'Artist password' });
      const go = () => tryUnlock(pw.value, () => { pw.value = ''; pw.classList.add('ee-bad'); setTimeout(() => pw.classList.remove('ee-bad'), 600); });
      pw.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') go(); });
      const wrap = el('span', { class: 'ee-ctl' }); wrap.append(pw, el('button', { class: 'ee-btn', type: 'button', onclick: go }, 'Unlock'));
      sec.appendChild(row('Unlock', wrap));
      return sec;
    }
    if (!unlocked()) {
      // no artist's settings yet, or they're saved unlocked: saving still needs the password
      sec.appendChild(el('p', { class: 'ee-note' }, ARTIST
        ? `Using the artist's settings${when ? ` (saved ${when})` : ''}, not locked.`
        : "None saved yet: the piece is using its factory defaults."));
      const pw = el('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password', 'aria-label': 'Artist password' });
      const go = () => tryUnlock(pw.value, () => { pw.value = ''; pw.classList.add('ee-bad'); setTimeout(() => pw.classList.remove('ee-bad'), 600); });
      pw.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') go(); });
      const wrap = el('span', { class: 'ee-ctl' }); wrap.append(pw, el('button', { class: 'ee-btn', type: 'button', onclick: go }, 'Artist'));
      sec.appendChild(row('Artist sign-in', wrap));
      return sec;
    }
    // unlocked by the artist
    sec.appendChild(el('p', { class: 'ee-note' }, ARTIST
      ? `🔓 Unlocked. The saved artist's settings${when ? ` (${when})` : ''} are the starting point; tune freely, then save.`
      : "🔓 Signed in. Tune the piece, then save these as the artist's settings."));
    const acts = el('div', { class: 'ee-actions' });
    acts.append(
      el('button', { class: 'ee-btn', type: 'button', onclick: () => saveArtist(true) }, "Save as artist's settings"),
      el('button', { class: 'ee-btn', type: 'button', onclick: factoryDefaults }, 'Factory defaults'),
      el('button', { class: 'ee-btn', type: 'button', onclick: lockAgain }, ARTIST && ARTIST.locked ? 'Lock again' : 'Sign out'),
    );
    sec.appendChild(acts);
    sec.appendChild(el('p', { class: 'ee-note' }, `Saving downloads <b>${O.file}.artist.js</b>. Put it in the <b>artist</b> folder next to the piece (replacing any older copy) and reload. It is saved locked.`));
    return sec;
  }
  function tryUnlock(pw, fail) {
    if (sha256hex(ARTIST_SALT + pw) !== ARTIST_HASH) { toast('Wrong password'); fail(); return; }
    try { sessionStorage.setItem(UNLOCK_KEY, ARTIST_HASH); } catch (e) {}
    // start from the saved artist's settings, not whatever was last tuned here
    // (with none saved yet, keep this computer's tuning: it's what the artist will save)
    if (ARTIST) try { const s = JSON.parse(localStorage.getItem(storeKey) || '{}'); delete s.p; delete s.seed; localStorage.setItem(storeKey, JSON.stringify(s)); } catch (e) {}
    toast('Unlocked');
    setTimeout(() => { location.href = location.pathname + '?panel=1'; }, 400);
  }
  function lockAgain() {
    try { sessionStorage.removeItem(UNLOCK_KEY); } catch (e) {}
    if (ARTIST && ARTIST.locked) try { const s = JSON.parse(localStorage.getItem(storeKey) || '{}'); delete s.p; delete s.seed; localStorage.setItem(storeKey, JSON.stringify(s)); } catch (e) {}
    location.href = location.pathname + '?panel=1';
  }
  function factoryDefaults() {
    const q = new URLSearchParams({ mode: EE.mode, seed: O.seed != null ? O.seed : 1, panel: 1 });
    for (const d of O.params) if (d.type !== 'action') q.set('p.' + d.key, d.type === 'toggle' ? (d.value ? 1 : 0) : d.value);
    toast('Factory defaults'); setTimeout(() => { location.href = location.pathname + '?' + q.toString(); }, 300);
  }
  function saveArtist(locked) {
    const p = {};
    for (const d of O.params) if (d.type !== 'action') p[d.key] = EE.p[d.key];
    const data = { piece: O.file, title: O.title, saved: new Date().toISOString(), locked: !!locked, seed: EE.seed, p };
    const body = `/* Essential Elements · ${O.title} · the artist's settings
   Saved ${data.saved} by ${O.artist || 'the artist'}.
   Keep this file in the "artist" folder next to ${O.file}.html. Any computer that
   opens the piece uses these settings${locked ? '; they are locked, and tuning needs the artist\'s password' : ''}.
   Delete the file to return to the factory defaults. */
EE.artistSettings(${JSON.stringify(data, null, 2)});
`;
    const a = el('a', { href: URL.createObjectURL(new Blob([body], { type: 'text/javascript' })), download: `${O.file}.artist.js` });
    document.body.appendChild(a); a.click(); a.remove();
    toast("Saved: move it into the artist folder");
  }

  function setMode(m) {
    EE.mode = m; EE.interactive = m === 'interactive';
    document.body.classList.toggle('ee-gallery', !EE.interactive);
    if (!EE.interactive) EE.paused = false;
    O.onMode && O.onMode(m, EE);
    saveState(); toast(EE.interactive ? 'Interactive mode' : 'Gallery mode');
    galleryKeepAlive();
  }
  function togglePanel(show) {
    if (!panel) return;
    panel.hidden = show === undefined ? !panel.hidden : !show;
    document.body.classList.toggle('ee-panel-open', !panel.hidden);
    if (!panel.hidden) { hideHint(); armPanelTimeout(); }
  }
  EE.togglePanel = togglePanel;
  // In Gallery mode an abandoned panel closes itself after 90 s.
  let panelT;
  function armPanelTimeout() {
    clearTimeout(panelT);
    if (!EE.interactive && panel && !panel.hidden) panelT = setTimeout(() => togglePanel(false), 90000);
  }
  function copyLink() {
    const url = location.href.split('?')[0] + '?' + settingsQuery();
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Link copied'), () => { prompt('Settings link:', url); });
  }
  function downloadSettings() {
    const data = { piece: O.file, title: O.title, saved: new Date().toISOString(), query: settingsQuery(), ...stateObj() };
    const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `${O.file}.settings.json` });
    document.body.appendChild(a); a.click(); a.remove();
  }
  function resetAll() {
    try { localStorage.removeItem(storeKey); } catch (e) {}
    location.href = location.pathname + '?panel=1';
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
  }

  // ------------------------------------------------------------- hint/idle
  function hideHint() { hintEl && hintEl.classList.add('gone'); }
  let idleT;
  function wake() {
    document.body.classList.remove('ee-idle');
    clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.add('ee-idle'), 3000);
    armPanelTimeout();
  }

  // ------------------------------------------------------- gallery support
  let wakeLock = null;
  async function galleryKeepAlive() {
    if (EE.interactive || EE.rendering) { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } return; }
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) {}
  }
  function galleryRecovery() {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') galleryKeepAlive(); });
    const recover = () => { if (!EE.interactive && !EE.rendering) setTimeout(() => location.reload(), 4000); };
    window.addEventListener('error', recover);
    const c = O.canvas && O.canvas();
    if (c) c.addEventListener('webglcontextlost', e => { e.preventDefault(); recover(); });
    if (EE.refresh > 0) setInterval(() => { if (!EE.interactive && panel.hidden) location.reload(); }, EE.refresh * 3600e3);
  }

  // ------------------------------------------------------------------ keys
  function onKey(e) {
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === 'i') { e.preventDefault(); togglePanel(); return; }
    if ((e.metaKey || e.ctrlKey) && k === 'p') { e.preventDefault(); exportStill('screen'); return; }
    if (k === 'escape' && panel && !panel.hidden) { togglePanel(false); return; }
    if (!EE.interactive || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (k === ' ') { e.preventDefault(); EE.paused = !EE.paused; toast(EE.paused ? 'Paused' : 'Playing'); return; }
    if (k === 'f') { toggleFullscreen(); return; }
    const pk = (O.keys || []).find(x => x.key === k);
    if (pk) { e.preventDefault(); pk.action(e); }
  }

  // ------------------------------------------------------------------ init
  EE.init = function (opts) {
    O = Object.assign({ params: [], keys: [] }, opts);
    O.params.forEach(d => { defaults[d.key] = d.value; if (!d.type) d.type = 'range'; });
    storeKey = 'EE:' + O.id;
    loadState();
    EE.random = mulberry32(EE.seed);
    EE.rng = seed => mulberry32((EE.seed ^ (seed * 2654435761)) >>> 0);   // independent streams
    document.title = O.title;
    injectCSS();
    stage = el('div', { id: 'ee-stage' });
    document.body.prepend(stage);
    EE.stage = stage;
    document.body.classList.toggle('ee-gallery', !EE.interactive);
    if (EE.rendering) document.body.classList.add('ee-render');
    return EE;
  };

  /** Call once the piece has created its canvas inside EE.stage. */
  EE.start = function () {
    window.addEventListener('resize', () => { if (!EE.rendering) layoutStage(); });
    if (EE.rendering) {
      window.__EE = renderAPI;
      setSize(window.innerWidth, window.innerHeight);
      if (EE.t0) renderAPI.advance(EE.t0);
      O.render();
      window.__EE_READY = true;
      return;
    }
    layoutStage();
    buildPanel();
    toastEl = el('div', { class: 'ee-toast', 'aria-live': 'polite' }); document.body.appendChild(toastEl);
    if (EE.interactive) {
      hintEl = el('div', { class: 'ee-hint' }, `Press <kbd>${MOD} I</kbd> for controls`);
      document.body.appendChild(hintEl); setTimeout(hideHint, 6000);
    }
    window.addEventListener('keydown', onKey);
    stage.addEventListener('dblclick', () => { if (EE.interactive) togglePanel(); });
    let lastTap = 0;
    stage.addEventListener('pointerup', e => {
      if (e.pointerType !== 'touch' || !EE.interactive) return;
      const now = performance.now(); if (now - lastTap < 320) { togglePanel(); lastTap = 0; } else lastTap = now;
    });
    ['pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach(ev => addEventListener(ev, wake, { passive: true }));
    wake();
    galleryKeepAlive(); galleryRecovery();
    if (new URLSearchParams(location.search).get('panel') === '1') {
      togglePanel(true);
    }
    saveState();
    if (EE.t0) renderAPI.advance(EE.t0, 60);
    rafId = requestAnimationFrame(frame);
  };

  /** Converts a pointer event on the stage into stage-space coordinates (handles rotation). */
  EE.pointer = function (e) {
    const vw = innerWidth, vh = innerHeight; let x = e.clientX, y = e.clientY;
    if (EE.rotate === 90) [x, y] = [y, vw - x];
    else if (EE.rotate === 270) [x, y] = [vh - y, x];
    return { x, y, nx: x / EE.width * 2 - 1, ny: y / EE.height * 2 - 1 };
  };
  EE.SIZES = SIZES;
})();
