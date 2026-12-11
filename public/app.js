/* Morning Deck — swipe-card client. Plain JS, no build step.
 * SAFETY: every gesture only POSTs a decision to this app's own /api/answers log.
 * Nothing here sends messages, buys, submits, or calls any outside service. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const TZ = 'America/New_York';
  const DIRS = ['right', 'left', 'up', 'down'];
  const COLORS = { right: '#19c37d', left: '#ff4f6d', up: '#ffaa1f', down: '#8b7cf6', tap3: '#38b6ff', undo: '#b08b2e' };
  const INK = { right: '#0e8a57', left: '#d62f50', up: '#b36b00', down: '#6a5ae0' }; // on-white variants (spec v2)
  const ICONS = {
    right: '<path d="M5 12h14M13 6l6 6-6 6"/>', left: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  };
  const TYPE_LABEL = { question: 'Question', choice: 'Choice', info: 'FYI' };
  // Feel prefs (Settings): haptics default on, sound default off, "Reduce effects" default off (OS reduced-motion also counts).
  const PREF = { haptics: 'md_haptics', sound: 'md_sound', reduceFx: 'md_reduce_fx', ambient: 'md_ambient' };
  const pref = (k, dflt) => { try { const v = localStorage.getItem(PREF[k]); return v === null ? dflt : v === '1'; } catch (_) { return dflt; } };
  const prefs = { haptics: pref('haptics', true), sound: pref('sound', false), reduceFx: pref('reduceFx', false), ambient: pref('ambient', false) }; // ambient bed: separate toggle, off by default, needs Sound on too
  const reduced = () => prefs.reduceFx || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  // Haptics: behind the Haptics toggle, guarded (iOS Safari has no vibrate); single pulses capped at 40 ms.
  // Patterns follow Sound Smith haptics-mix-v1 (cleaned): no pulse < 10 ms, no gap < 50 ms (Android can't render/discern less).
  const cleanVib = (p) => (Array.isArray(p) ? p : [p]).map((v, i) => (i % 2 ? Math.max(50, v) : clamp(v, 10, 40)));
  const buzz = (p) => { if (!prefs.haptics || typeof navigator.vibrate !== 'function') return; try { navigator.vibrate(cleanVib(p)); } catch (_) {} };
  const HAPTIC = { arm: 10, right: [12, 50, 18], left: [18], up: [10, 50, 10], down: [10], tap3: [12, 50, 18], undo: [10, 60, 10], cleared: [30, 50, 30, 50, 40] };
  // Sound: one shared WebAudio context, created/unlocked on the first tap after Sound is turned on. Everything is
  // synthesized here (no audio files): swish = filtered noise ~120 ms, thunk = short pitched-down sine, chime = 3 rising notes.
  const sfx = (() => {
    let ctx = null, master = null, noise = null;
    const VOL = 0.18;
    function ensure() {
      if (!prefs.sound) return null;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
      try {
        if (!ctx) { ctx = new AC(); master = ctx.createGain(); master.gain.value = VOL; master.connect(ctx.destination); }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      } catch (_) { return null; }
      return ctx;
    }
    function noiseBuf() {
      if (noise) return noise;
      const n = Math.floor(ctx.sampleRate * 0.2); noise = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      return noise;
    }
    function env(g, t, peak, a, dur) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
    function tone(freq, t, dur, peak, type = 'sine', to) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
      env(g, t, peak, 0.006, dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
    }
    const SW = { right: [1800, 4200], left: [2600, 900], up: [1400, 5200], down: [2200, 700], tap3: [1600, 3200] };
    // Sound Smith pack (morning-deck-v1): 15 Ogg Opus cues, fetched + decoded once after Sound is on and the first tap
    // unlocks audio. Until a cue is decoded (or if the browser can't decode Opus) the synth sounds below play instead.
    const CUES = ['arm_tick', 'swish_right', 'swish_left', 'swish_up', 'swish_down', 'confirm_soft', 'dismiss_soft', 'sheet_open',
      'card_reveal', 'deck_complete', 'error_soft', 'app_open', 'remove_tick', 'tour_nudge', 'tour_ok',
      // morning-deck-v2 add-on cues (pack-only, no synth fallback); the ambient bed is fetched only when its toggle is on
      'priority_urgent', 'undo', 'streak', 'new_questions',
      // morning-deck-v3-variations add-on: 3 extra takes per cue below (v1 file = take 0); random, never the same take twice running
      ...['swish_right', 'swish_left', 'swish_up', 'swish_down', 'arm_tick', 'card_reveal'].flatMap((n) => [1, 2, 3].map((i) => `${n}_0${i}`))];
    const VARIANTS = 3, lastTake = {};
    // md:pickTake (pure; test/sound-variations.js evaluates this line) - random index in [0,n) that differs from `last`
    const pickTake = (n, last, rnd = Math.random) => { if (n < 2) return 0; let i = Math.floor(rnd() * (n - 1)); if (last != null && i >= last) i++; return i; };
    const bufs = {}, ready = {}; let loading = false;
    function fetchCue(n) {
      return (ready[n] = ready[n] || fetch(`/assets/sfx/${n}.ogg`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
        .then((a) => new Promise((ok, no) => ctx.decodeAudioData(a, ok, no))).then((b) => { bufs[n] = b; return b; }));
    }
    function load() {
      if (loading || !ctx) return; loading = true;
      for (const n of CUES) fetchCue(n).catch(() => {});
    }
    let bed = null; // { src, g } while the ambient bed plays
    function stopBed() { if (!bed) return; try { bed.src.stop(); } catch (_) {} bed = null; }
    function cue(name) { // true if the pack cue played; false -> caller falls back to synth
      if (!ensure()) return true; // sound off: nothing should play at all
      let b = bufs[name]; if (!b) return false;
      if (bufs[`${name}_01`]) { // variation pool: only takes that have decoded; v1 file stays the fallback
        const takes = [name, ...[1, 2, 3].slice(0, VARIANTS).map((i) => `${name}_0${i}`)].filter((n) => bufs[n]);
        const i = pickTake(takes.length, lastTake[name] != null && lastTake[name] < takes.length ? lastTake[name] : null); lastTake[name] = i; b = bufs[takes[i]];
      }
      try { const src = ctx.createBufferSource(); src.buffer = b; const g = ctx.createGain(); g.gain.value = 1 / VOL * 0.5; src.connect(g).connect(master); src.start(); return true; } catch (_) { return false; }
    }
    const THUNK = { right: 'confirm_soft', tap3: 'confirm_soft', left: 'dismiss_soft', up: 'remove_tick', down: 'remove_tick' };
    return {
      unlock() { if (ensure()) load(); },
      cue(name) { cue(name); }, // pack-only cues (no synth equivalent)
      cueWhenReady(name) { if (ensure()) fetchCue(name).then(() => cue(name)).catch(() => {}); }, // e.g. app_open on the very first tap
      startBed() { // ambient loop at its mastered level (same gain as the other pack cues); never stacks
        if (bed || !prefs.ambient || document.hidden || !ensure()) return;
        fetchCue('amb_morning_bed').then((b) => {
          if (bed || !prefs.ambient || !prefs.sound || document.hidden) return;
          const src = ctx.createBufferSource(); src.buffer = b; src.loop = true; const g = ctx.createGain(); g.gain.value = 1 / VOL * 0.5;
          src.connect(g).connect(master); src.start(); bed = { src, g };
        }).catch(() => {});
      },
      stopBed,
      swish(dir) {
        if (cue(`swish_${dir === 'tap3' ? 'up' : dir}`)) return; const t = ctx.currentTime, [f0, f1] = SW[dir] || SW.right;
        const src = ctx.createBufferSource(); src.buffer = noiseBuf();
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2; bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + 0.12);
        const g = ctx.createGain(); env(g, t, 0.5, 0.02, 0.12); src.connect(bp).connect(g).connect(master); src.start(t); src.stop(t + 0.14);
      },
      thunk(dir) {
        if (cue(THUNK[dir] || 'confirm_soft')) return; const t = ctx.currentTime + 0.02;
        const f = { right: 330, left: 196, up: 262, down: 220, tap3: 294 }[dir] || 262;
        tone(f, t, 0.09, 0.6, 'sine', f * 0.6); tone(f * 2, t, 0.04, 0.12, 'triangle');
      },
      chime() { if (cue('deck_complete')) return; const t = ctx.currentTime + 0.02; [523.25, 659.25, 783.99].forEach((f, i) => tone(f, t + i * 0.11, 0.32, 0.35, 'sine')); },
    };
  })();
  let firstTap = true;
  window.addEventListener('pointerdown', () => {
    if (!prefs.sound) return;
    sfx.unlock();
    if (firstTap) { firstTap = false; sfx.cueWhenReady('app_open'); } // only the first tap after open, only with Sound on
    if (prefs.ambient && state.loaded) sfx.startBed(); // bed waits for a tap once the deck has rendered
  }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) sfx.stopBed(); });

  const MAX_PHOTOS = 6, MAX_EDGE = 1600, PHOTO_QUALITY = 0.85, MAX_UPLOAD = 8 * 1024 * 1024;
  const dragReset = {}; // swipe-down-to-dismiss resets per sheet (filled in by sheetDrag below)
  const state = { deck: [], history: [], session: [], loaded: false, busy: false, taps: [], sheetCard: null, sheetGesture: 'tap3', sheetOpenedAt: 0, locked: false, photos: [] };
  const el = {
    stack: $('#stack'), cleared: $('#cleared'), app: $('#app'), count: $('#countNum'), counter: $('#counter'),
    progress: $('#progressFill'), tint: $('#tint'), toast: $('#toast'), undo: $('#btnUndo'), status: $('#statusPill'),
    sheetWrap: $('#sheetWrap'), sheetScroll: $('#sheetScroll'), reply: $('#replyText'), save: $('#sheetSave'),
    photoBtn: $('#photoBtn'), photoBtnLabel: $('#photoBtnLabel'), photoInput: $('#photoInput'), thumbs: $('#thumbs'),
  };

  // ---------- helpers ----------
  function h(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'style') n.style.cssText = v; else if (k === 'html') n.innerHTML = v; else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  }
  const svgIcon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = d; return s; };
  function fmtTime(iso) {
    const d = new Date(iso);
    const t = d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
    const mins = Math.round((Date.now() - d) / 60000);
    let rel = mins < 1 ? 'just now' : mins < 60 ? `${mins}m ago` : mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`;
    const sameDay = d.toLocaleDateString('en-US', { timeZone: TZ }) === new Date().toLocaleDateString('en-US', { timeZone: TZ });
    return sameDay ? `${t} · ${rel}` : `${d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' })}, ${t}`;
  }
  // How long a card has waited / how soon it expires: a nudge for the ones that slipped past earlier mornings.
  function ageChip(card, now = Date.now()) {
    if (card.builtin) return null;
    const exp = card.expiresAt ? Date.parse(card.expiresAt) - now : NaN;
    if (exp > 0 && exp < 12 * 3600e3) { const hrs = Math.max(1, Math.round(exp / 3600e3)); return { cls: 'chip-due', text: `Expires in ${hrs}h` }; }
    const age = now - Date.parse(card.createdAt);
    if (age >= 24 * 3600e3) { const d = Math.floor(age / 86400e3); return { cls: 'chip-stale', text: `Waiting ${d} day${d > 1 ? 's' : ''}` }; }
    return null;
  }
  // Due date shown prominently on the card: dueAt (or `due`); a card with only expiresAt shows "Respond by".
  const etDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
  function dueInfo(card, now = Date.now()) {
    if (card.builtin) return null;
    const raw = card.dueAt || card.due || card.expiresAt; const t = raw ? Date.parse(raw) : NaN;
    if (Number.isNaN(t)) return null;
    const word = card.dueAt || card.due ? 'Due' : 'Respond by';
    const time = new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
    const day = new Date(t).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
    const today = etDay(now), d = etDay(t), tomorrow = etDay(now + 864e5);
    if (t < now) return { cls: 'due-over', text: `Overdue · ${word.toLowerCase()} ${d === today ? time : day}` };
    if (d === today) return { cls: 'due-today', text: `${word} today · ${time}` };
    if (d === tomorrow) return { cls: 'due-soon', text: `${word} tomorrow · ${time}` };
    return { cls: 'due-later', text: `${word} ${day}` };
  }
  // Display name comes from the server (MD_GREETING_NAME); cached so the header doesn't flicker on the next launch.
  const NAME_KEY = 'md_greeting_name';
  const config = { demo: false, uploads: true, greetingName: (() => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } })() };
  function greeting() {
    const now = new Date();
    const hr = +now.toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' });
    const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const date = now.toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
    $('#greeting').textContent = `${part}${config.greetingName ? `, ${config.greetingName}` : ''} · ${date}`;
  }
  async function loadConfig() {
    try {
      const c = await api('/api/config');
      Object.assign(config, { demo: !!c.demo, uploads: c.uploads !== false, greetingName: c.greetingName || '', clearedNote: c.clearedNote || '', snoozeNote: c.snoozeNote });
      try { localStorage.setItem(NAME_KEY, config.greetingName); } catch (_) {}
    } catch (_) { /* older server or offline: keep cached values */ }
    greeting();
    const demoBanner = $('#demoBanner'); if (demoBanner) demoBanner.hidden = !config.demo;
    document.documentElement.classList.toggle('demo', config.demo);
    const photoRow = el.photoBtn && el.photoBtn.closest('.photo-row'); if (photoRow) photoRow.hidden = !config.uploads;
  }
  let toastTimer;
  function toast(msg, color = '#fff', ms = 1900, action) {
    el.toast.innerHTML = '';
    el.toast.append(h('i', { style: `--c:${color}` }), msg);
    el.toast.classList.toggle('has-action', !!action);
    if (action) { // e.g. an Undo button right where the eye already is
      const b = h('button', { type: 'button', class: 'toast-act', 'aria-label': action.aria || action.label }, action.label);
      b.addEventListener('click', (e) => { e.stopPropagation(); el.toast.classList.remove('show'); action.run(); });
      el.toast.append(b);
      el.toast.style.setProperty('--ms', ms + 'ms');
      el.toast.append(h('span', { class: 'toast-time', 'aria-hidden': 'true' })); // drains while Undo is on offer
    }
    el.toast.classList.toggle('long', ms > 2500);
    el.toast.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
  }
  function setStatus(msg) { el.status.hidden = !msg; el.status.textContent = msg || ''; }

  // ---------- fetch layer ----------
  // One code path: the app always talks to /api/*. Normally that's the server; in the static demo (GitHub Pages,
  // window.MD_STATIC_DEMO, or ?demo=static) an in-browser mock answers instead. Nothing else changes.
  const STATIC_DEMO = window.MD_STATIC_DEMO === true || /\.github\.io$/i.test(location.hostname) || new URLSearchParams(location.search).get('demo') === 'static';
  // window.MD_API_FETCH: a page can plug in its own /api/* implementation (the friends app answers from this browser's storage).
  const LOCAL_API = typeof window.MD_API_FETCH === 'function';
  const rawFetch = LOCAL_API ? window.MD_API_FETCH : STATIC_DEMO ? mockApi() : (path, opts) => fetch(path, opts);
  let inflight = 0; // API calls in progress; an app update waits for these before reloading
  const apiFetch = (path, opts) => { inflight++; return Promise.resolve().then(() => rawFetch(path, opts)).finally(() => { inflight--; }); };
  function mockApi() {
    // Deck = demo-deck.json (built by scripts/build-pages.js from scripts/sample-cards.js + the feedback card, gestures
    // already resolved). Answers live in memory only, so every reload is a fresh deck. Nothing leaves the browser.
    const answers = [];
    let deckP;
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const etDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const loadCards = () => deckP || (deckP = fetch(window.MD_DEMO_DECK_URL || 'demo-deck.json', { cache: 'no-cache' })
      .then((r) => { if (!r.ok) throw new Error('demo deck missing'); return r.json(); })
      .then((d) => { const now = Date.now(), day = etDay(); return d.cards.map((c) => ({ ...c, id: c.id.replace('{date}', day), createdAt: new Date(now - (c.createdAgoMin || 0) * 60000).toISOString(), status: 'pending' })); })
      .catch((e) => { deckP = null; throw e; }));
    const active = () => answers.filter((a) => !a.undone);
    return async (path, opts = {}) => {
      const p = String(path).split('?')[0];
      const method = (opts.method || 'GET').toUpperCase();
      const body = typeof opts.body === 'string' && opts.body ? JSON.parse(opts.body) : {};
      if (p === '/api/config') return reply(200, { demo: true, static: true, greetingName: '', uploads: false });
      if (p === '/api/health') return reply(200, { ok: true, demo: true, static: true });
      if (p.startsWith('/api/uploads')) return reply(403, { error: 'photos are disabled in the demo' });
      const cards = await loadCards();
      if (p === '/api/deck' && method === 'GET') {
        const done = new Set(active().map((a) => a.cardId));
        const list = cards.filter((c) => !done.has(c.id));
        return reply(200, { generatedAt: new Date().toISOString(), count: list.length, cards: list, demo: true });
      }
      if (p === '/api/answers' && method === 'GET') return reply(200, { count: active().length, answers: active(), demo: true });
      if (p === '/api/answers' && method === 'POST') {
        const card = cards.find((c) => c.id === body.cardId);
        if (!card) return reply(404, { error: 'unknown cardId' });
        const g = card.gestures[body.gesture];
        if (!g) return reply(400, { error: 'unknown gesture' });
        if (active().some((a) => a.cardId === card.id)) return reply(409, { error: 'card is answered' });
        const now = new Date().toISOString();
        const a = { id: `ans_demo_${uid().slice(0, 8)}`, cardId: card.id, source: card.source, cardTitle: card.title, cardType: card.type, sample: card.sample,
          gesture: body.gesture, label: g.label, value: body.value !== undefined ? body.value : g.value, text: body.text, answeredAt: body.answeredAt || now, recordedAt: now,
          replyTo: card.replyTo, builtin: card.builtin || undefined, demo: true };
        answers.push(a);
        return reply(201, { answer: a, card });
      }
      if (p === '/api/answers/undo' && method === 'POST') {
        const t = [...answers].reverse().find((a) => !a.undone && (!body.answerId || a.id === body.answerId));
        if (t) t.undone = true;
        return reply(201, { undo: { gesture: 'undo', undoes: t && t.id, demo: true }, card: null });
      }
      return reply(404, { error: 'not found' });
    };
  }

  // ---------- stay signed in (installed app) ----------
  // A signed-in phone keeps a device key in IndexedDB ('md-auth'/'kv'/'devkey'; cache updates never clear it). If the
  // cookie is gone (app relaunch, cleared cookies), the key buys a fresh cookie for what's left of the 180-day session.
  const authDb = (mode, fn) => new Promise((resolve) => {
    try {
      const o = indexedDB.open('md-auth', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('kv');
      o.onsuccess = () => { try { const t = o.result.transaction('kv', mode); const r = fn(t.objectStore('kv')); t.oncomplete = () => resolve(r && r.result); t.onerror = () => resolve(null); } catch (_) { resolve(null); } };
      o.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
  const getDevKey = () => authDb('readonly', (s) => s.get('devkey'));
  // At most ONE renew per page load, capped at 4 s (IndexedDB + network). Whatever happens, a later 401 goes straight to
  // the sign-in lock: no retry loop, no reload.
  let renewing = null;
  const withTimeout = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(() => r(false), ms))]);
  function renewSession() {
    if (STATIC_DEMO || LOCAL_API) return Promise.resolve(false);
    return renewing || (renewing = withTimeout((async () => {
      const key = await getDevKey(); if (!key) return false;
      const ac = typeof AbortController === 'function' ? new AbortController() : null; const t = setTimeout(() => ac && ac.abort(), 3500);
      try {
        const r = await fetch('/signin/renew', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }), signal: ac && ac.signal });
        if (r.status === 401) await authDb('readwrite', (s) => s.delete('devkey'));
        return r.ok;
      } catch (_) { return false; } finally { clearTimeout(t); }
    })(), 4000)); // result kept for this page load: concurrent 401s share it; each api() call retries at most once
  }
  let keyAsked = false;
  async function ensureDeviceKey() {
    if (STATIC_DEMO || LOCAL_API || keyAsked) return; keyAsked = true;
    if (await getDevKey()) return;
    try {
      const r = await fetch('/api/session/key', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.ok) { const j = await r.json(); if (j.key) await authDb('readwrite', (s) => s.put(j.key, 'devkey')); }
    } catch (_) {}
  }

  // ---------- API + offline outbox ----------
  async function api(path, opts = {}) {
    let res = await apiFetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (res.status === 401 && await renewSession()) res = await apiFetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (res.status === 200 && !keyAsked) ensureDeviceKey();
    if (res.status === 401) { showLocked(); const e = new Error('unauthorized'); e.status = 401; throw e; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || res.statusText); e.status = res.status; e.data = data; throw e; }
    return data;
  }
  // transient = worth retrying later (offline, tunnel/server down, rate limited)
  const transient = (e) => !e.status || e.status >= 500 || e.status === 408 || e.status === 429;
  // Upload one processed photo. X-Client-Upload-Id makes retries idempotent (same photo -> same upload id).
  async function uploadPhoto(p) {
    const go = () => apiFetch('/api/uploads', { method: 'POST', credentials: 'same-origin', body: p.blob,
      headers: { 'Content-Type': p.mime || 'application/octet-stream', 'X-Client-Upload-Id': p.clientUploadId, ...(p.width ? { 'X-Image-Width': String(p.width), 'X-Image-Height': String(p.height) } : {}) } });
    let res = await go(); if (res.status === 401 && await renewSession()) res = await go();
    if (res.status === 401) { showLocked(); const e = new Error('unauthorized'); e.status = 401; throw e; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || res.statusText); e.status = res.status; throw e; }
    return data;
  }
  async function sendAnswer(payload, photos) {
    const body = { ...payload };
    if (photos && photos.length) { body.attachments = []; for (const p of photos) body.attachments.push((await uploadPhoto(p)).id); }
    return api('/api/answers', { method: 'POST', body: JSON.stringify(body) });
  }

  // Plain answers queue in localStorage; replies with photos queue in IndexedDB (blobs included) so nothing is lost offline.
  const OUTBOX = 'md_outbox_v1';
  const outbox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX)) || []; } catch { return []; } };
  const setOutbox = (l) => localStorage.setItem(OUTBOX, JSON.stringify(l));
  const idb = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('morning-deck', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('outbox', { keyPath: 'id' });
      r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); };
    }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('outbox', mode); const req = fn(t.objectStore('outbox')); t.oncomplete = () => res(req && req.result); t.onerror = t.onabort = () => rej(t.error); }); };
    return { put: (v) => tx('readwrite', (st) => st.put(v)), del: (k) => tx('readwrite', (st) => st.delete(k)), all: () => tx('readonly', (st) => st.getAll()).catch(() => []) };
  })();
  let flushing = null, retryTimer;
  function flushOutbox() { return flushing || (flushing = doFlush().finally(() => { flushing = null; })); }
  async function doFlush() {
    let list = outbox();
    while (list.length) {
      try { await api('/api/answers', { method: 'POST', body: JSON.stringify(list[0]) }); }
      catch (e) { if (transient(e)) break; /* still offline */ }
      list = outbox().filter((p) => p.clientAnswerId !== list[0].clientAnswerId); setOutbox(list);
    }
    let photoItems = await idb.all(), failed = 0;
    for (const it of photoItems) {
      if (list.length) break; // offline: don't hammer
      try { await sendAnswer(it.payload, it.photos); await idb.del(it.id); }
      catch (e) {
        if (transient(e)) break;
        if (e.status === 401) break;
        failed++; await idb.put({ ...it, error: e.message, failedAt: new Date().toISOString() }).catch(() => {}); // keep it, never drop photos
      }
    }
    photoItems = await idb.all();
    const waiting = list.length + photoItems.length;
    const pics = photoItems.reduce((n, it) => n + it.photos.length, 0);
    const bad = photoItems.find((it) => it.error && failed);
    setStatus(bad ? `Couldn't sync a reply with photos (${bad.error}) · tap to retry`
      : waiting ? `Offline · ${waiting} answer${waiting > 1 ? 's' : ''}${pics ? ` (${pics} photo${pics > 1 ? 's' : ''})` : ''} waiting to sync` : '');
    clearTimeout(retryTimer);
    if (waiting) retryTimer = setTimeout(flushOutbox, 30000);
    return waiting;
  }

  async function loadDeck({ initial = false } = {}) {
    try {
      const data = await api('/api/deck');
      const queued = new Set([...outbox(), ...(await idb.all()).map((it) => it.payload)].map((p) => p.cardId));
      const had = new Set(state.deck.map((c) => c.id)), wasLoaded = state.loaded;
      state.deck = foldDeck(data.cards.filter((c) => !queued.has(c.id)));
      // New questions arrived: a later refetch (e.g. back to the app with an empty deck) brought bot cards we didn't have.
      if (!initial && wasLoaded && data.cards.some((c) => !c.builtin && !had.has(c.id) && !queued.has(c.id))) sfx.cue('new_questions');
      state.loaded = true;
      if (!state.session.length && !state.deck.length) loadTodaySummary();
      render({ deal: initial });
    } catch (e) {
      if (e.status === 401) return;
      state.loaded = true; setStatus('Offline · showing nothing new'); render();
    }
  }
  // Above-the-fold ordering (scripts/assemble.js sets card.rank + card.aboveFold). aboveFold cards first, in rank order,
  // then a 'More (N)' divider card; the rest stay hidden in state.belowFold until the divider is tapped.
  // No card with aboveFold set: the server's order, unchanged.
  const DIVIDER_ID = 'md-more-divider';
  function foldDeck(cards) {
    state.belowFold = [];
    if (state.foldOpen || !cards.some((c) => c.aboveFold === true)) return cards;
    const byRank = (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity);
    const top = cards.filter((c) => c.aboveFold === true).sort(byRank);
    const rest = cards.filter((c) => c.aboveFold !== true);
    const restSorted = [...rest.filter((c) => !c.builtin).sort(byRank), ...rest.filter((c) => c.builtin)];
    if (!restSorted.length) return top;
    state.belowFold = restSorted;
    return [...top, { id: DIVIDER_ID, divider: true, count: restSorted.length, title: `More (${restSorted.length})`, source: 'Morning Deck' }];
  }
  function openFold() {
    const i = state.deck.findIndex((c) => c.divider);
    if (i < 0) return;
    state.foldOpen = true;
    state.deck.splice(i, 1, ...(state.belowFold || []));
    state.belowFold = [];
    const n = el.stack.querySelector(`.card[data-id="${DIVIDER_ID}"]`); if (n) n.remove();
    render({ deal: true });
  }
  function buildDivider(card) {
    const node = h('article', { class: 'card card-divider', 'data-id': card.id, 'data-type': 'divider', role: 'button', tabindex: '0', 'aria-label': `More cards: ${card.count}. Tap to show them.` },
      h('div', { class: 'divider-inner' },
        h('div', { class: 'divider-emoji', 'aria-hidden': 'true' }, '🗂️'),
        h('h2', {}, `More (${card.count})`),
        h('p', { class: 'body' }, 'That’s the top 5. Tap to see the rest of today’s cards.'),
        h('span', { class: 'chip' }, 'Tap to show')));
    node.addEventListener('click', openFold);
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFold(); } });
    return node;
  }
  async function loadTodaySummary() {
    try {
      const now = new Date();
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
      const since = new Date(new Date(`${p.year}-${p.month}-${p.day}T00:00:00Z`).getTime() - 14 * 3600e3); // generous window
      const data = await api('/api/answers?since=' + encodeURIComponent(since.toISOString()));
      state.todayAnswers = data.answers.filter((a) => new Date(a.recordedAt).toLocaleDateString('en-US', { timeZone: TZ }) === now.toLocaleDateString('en-US', { timeZone: TZ }));
      if (!state.deck.length) renderCleared(false);
    } catch (_) {}
  }

  // ---------- card DOM ----------
  // Bot emblems (asset pack): matched by bot name; anything unmatched keeps the emoji avatar.
  const EMBLEMS = [['chief', /chief|staff/i], ['trip', /trip|travel|flight/i], ['money', /money|billing|financ|budget|expense|bank/i],
    ['code', /code|dev|github|build/i], ['mail', /mail|inbox|email/i], ['health', /health|fitness|meal|doctor/i]];
  const emblemFor = (source) => { const m = EMBLEMS.find(([, re]) => re.test(source || '')); return m ? `/assets/emblems/emblem-${m[0]}.svg` : null; };
  const avatarFor = (card) => {
    const src = !card.builtin && emblemFor(card.source);
    return src ? h('div', { class: 'avatar avatar-emblem' }, h('img', { src, alt: '', width: '40', height: '40', decoding: 'async', draggable: 'false' }))
      : h('div', { class: 'avatar' }, card.emoji || '🤖');
  };
  const icon = (name, cls = 'pk-icon') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', cls); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `/assets/icons.svg#i-${name}`); s.append(u); return s; };
  function buildCard(card) {
    if (card.divider) return buildDivider(card);
    const g = card.gestures;
    const accent = card.color || '#7c6cf2';
    const due = dueInfo(card);
    const node = h('article', { class: 'card' + (due && due.cls === 'due-over' ? ' card-overdue' : due && due.cls === 'due-today' ? ' card-due-today' : ''), 'data-due': due ? due.cls : null, 'data-id': card.id, 'data-type': card.type, 'data-builtin': card.builtin ? '1' : null, style: `--accent:${accent}`, 'aria-label': `${card.source}: ${card.title}` });
    node.append(h('div', { class: 'card-lit', 'aria-hidden': 'true' }), h('div', { class: 'card-wash' }), h('div', { class: 'card-edge', 'aria-hidden': 'true' }), h('div', { class: 'card-ring' }));
    if (card.sample) node.append(h('div', { class: 'ribbon', title: 'Example data, not a real request' }, 'SAMPLE'));
    node.append(h('header', { class: 'card-head' },
      avatarFor(card),
      h('div', { class: 'who' }, h('div', { class: 'bot' }, card.source), h('div', { class: 'meta' }, card.builtin ? 'Your daily check-in · last card' : fmtTime(card.createdAt) + (card.sample ? ' · sample' : '')))));
    node.append(card.builtin
      ? h('div', { class: 'chips' }, h('span', { class: 'chip' }, 'Feedback'), h('span', { class: 'chip chip-soft' }, '1 minute'))
      : h('div', { class: 'chips' },
        h('span', { class: 'chip' }, TYPE_LABEL[card.type] || card.type),
        due && due.cls !== 'due-later' ? h('span', { class: `chip chip-${due.cls}`, 'aria-label': due.text }, due.cls === 'due-over' ? 'Overdue' : due.cls === 'due-today' ? 'Due today' : 'Due tomorrow') : null,
        h('span', { class: `chip prio-${card.priority}` }, card.priority === 'high' ? 'High priority' : card.priority === 'low' ? 'Low' : 'Normal'),
        ...((a) => (a ? [h('span', { class: `chip ${a.cls}` }, a.text)] : []))(ageChip(card)),
        card.stale ? h('span', { class: 'chip chip-relevant', title: 'Pending 7+ days' }, 'Still relevant?') : null));
    { const du = dueInfo(card); if (du) node.append(h('div', { class: `due-line ${du.cls}` }, h('span', { class: 'due-ico', 'aria-hidden': 'true' }, '⏰'), du.text)); }
    node.append(h('h2', { class: card.title.length > 110 ? 'title-xl' : card.title.length > 64 ? 'title-long' : null }, card.title));
    if (card.body) node.append(h('p', { class: 'body' }, card.body));
    if (card.type === 'choice') {
      const ul = h('ul', { class: 'options' });
      for (const d of ['right', 'left', 'down', 'up']) {
        if (!g[d] || g[d].disabled) continue;
        const a = h('span', { class: 'arrow', style: `background:${INK[d] || COLORS[d]}` }); a.append(svgIcon(ICONS[d])); a.firstChild.style.cssText = 'width:15px;height:15px;fill:none;stroke:#fff;stroke-width:3;stroke-linecap:round;stroke-linejoin:round';
        ul.append(h('li', {}, a, g[d].label));
      }
      node.append(ul);
    }
    else if (card.details) node.append(h('div', { class: 'peek' }, card.details.replace(/^EXAMPLE DATA[^\n]*\n+/i, '')));
    if (card.builtin) {
      node.append(h('div', { class: 'fb-ideas', 'aria-hidden': 'true' },
        [['💡', 'Ideas'], ['🐞', 'Bugs'], ['✨', 'Wishes'], ['📷', 'Screenshots']].map(([e, t], i) => h('span', { style: `--i:${i}` }, h('b', {}, e), t))));
      node.append(h('div', { class: 'fb-sun', 'aria-hidden': 'true' }, h('i'), h('i')));
    }
    node.append(h('div', { class: 'spacer' }));
    node.append(h('div', { class: 'tap-hint' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')),
      h('span', { html: card.builtin ? 'Triple-tap to <b>suggest</b> · photos welcome' : `Triple-tap for ${card.details ? '<b>details</b> &amp; ' : ''}a custom reply` })));
    for (const d of DIRS) {
      if (!g[d] || g[d].disabled) continue;
      const hint = h('div', { class: `hint hint-${d}` }); hint.append(svgIcon(ICONS[d]), h('span', {}, g[d].label));
      node.append(hint);
      const label = g[d].label;
      node.append(h('div', { class: `stamp stamp-${d}`, style: `--fs:${label.length > 11 ? 22 : label.length > 8 ? 26 : label.length > 5 ? 32 : 42}px` }, h('span', { class: 'stamp-ico', 'aria-hidden': 'true' }), label));
    }
    node.append(h('div', { class: 'stamp stamp-tap3', style: '--fs:34px' }, card.builtin ? 'Thanks!' : 'Replied'));
    const P = { passive: true }; // nothing here calls preventDefault: touch-action:none on .card already owns the gesture
    node.addEventListener('pointerdown', onDown, P);
    node.addEventListener('pointermove', onMove, P);
    node.addEventListener('pointerup', onUp, P);
    node.addEventListener('pointercancel', onCancel, P);
    node.addEventListener('lostpointercapture', onCancel, P);
    return node;
  }
  function skeleton() {
    const s = h('article', { class: 'card skeleton', 'data-depth': '0', style: '--depth:0' });
    s.append(h('div', { class: 'card-head' }, h('div', { class: 'avatar sk' }), h('div', { class: 'who' }, h('div', { class: 'sk', style: 'height:14px;width:55%' }), h('div', { class: 'sk', style: 'height:11px;width:35%;margin-top:8px' }))),
      h('div', { class: 'sk', style: 'height:26px;width:85%;margin-top:30px' }), h('div', { class: 'sk', style: 'height:26px;width:60%;margin-top:10px' }),
      h('div', { class: 'sk', style: 'height:14px;width:95%;margin-top:22px' }), h('div', { class: 'sk', style: 'height:14px;width:88%;margin-top:10px' }), h('div', { class: 'sk', style: 'height:14px;width:70%;margin-top:10px' }));
    return s;
  }

  // ---------- render ----------
  // lazy (after a swipe): the hidden 4th card is built when the main thread is idle, not in the frame the card leaves.
  let idleRender = 0;
  function scheduleIdleRender() {
    if (idleRender) return;
    const run = () => { idleRender = 0; if (drag || state.busy) return scheduleIdleRender(); render(); };
    idleRender = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 700 }) : setTimeout(run, 250);
  }
  // Urgent cue: once when a high-priority or overdue card becomes the top card (cards carry priority high|normal|low and dueAt).
  let lastTopId = null;
  function noteTop(card) {
    const id = card && !card.divider ? card.id : null;
    if (id === lastTopId) return; lastTopId = id;
    if (id && (card.priority === 'high' || (dueInfo(card) || {}).cls === 'due-over')) setTimeout(() => { if (lastTopId === id) sfx.cue('priority_urgent'); }, 220);
  }
  function render({ deal = false, lazy = false } = {}) {
    if (state.locked) return;
    const visible = state.deck.slice(0, 4);
    const existing = new Map([...el.stack.children].filter((n) => n.dataset.id && !n.classList.contains('flying')).map((n) => [n.dataset.id, n]));
    [...el.stack.children].forEach((n) => { if (!n.dataset.id) n.remove(); });
    visible.forEach((card, i) => {
      let node = existing.get(card.id);
      existing.delete(card.id);
      const fresh = !node;
      if (fresh && lazy && i >= 3) { scheduleIdleRender(); return; }
      if (fresh) {
        node = buildCard(card);
        node.dataset.depth = '3'; node.style.setProperty('--depth', 3);
        el.stack.appendChild(node);
        if (i < 3 && !deal) node.getBoundingClientRect(); // let it rise from the back (only first load / undo, never mid-swipe)
      }
      node.classList.remove('dragging');
      node.style.transform = ''; node.style.opacity = '';
      node.style.zIndex = String(20 - i);
      const apply = () => { node.dataset.depth = String(i); node.style.setProperty('--depth', i); };
      if (fresh && deal && !reduced()) setTimeout(apply, 90 * (visible.length - i)); else apply();
    });
    existing.forEach((n) => n.remove());
    noteTop(state.deck[0]);
    const top = el.stack.querySelector('.card[data-depth="0"]:not(.flying)') || el.stack.querySelector(`.card[data-id="${CSS.escape(visible[0]?.id || '')}"]`);
    // labels on fallback buttons
    const g = state.deck[0]?.gestures;
    for (const d of DIRS) {
      const btn = document.querySelector(`.act[data-g="${d}"]`), sp = btn.querySelector('span');
      const lbl = g ? g[d].label : { right: 'Yes', left: 'No', up: 'Later', down: 'Skip' }[d];
      if (sp.textContent !== lbl) sp.textContent = lbl; // write only on change: no relayout of the bar per swipe
      btn.disabled = !g || !!g[d].disabled;
      const aria = g ? `${lbl}: ${state.deck[0].title}` : lbl; // screen readers hear what the button answers
      if (btn.getAttribute('aria-label') !== aria) btn.setAttribute('aria-label', aria);
    }
    const t3 = document.querySelector('.act-tap3');
    const t3l = (g && g.tap3 && g.tap3.label) || 'Reply', t3s = t3.querySelector('span');
    t3.disabled = !g; if (t3s.textContent !== t3l) t3s.textContent = t3l;
    el.undo.disabled = !state.history.length;
    // counters
    const n = state.deck.filter((c) => !c.divider).length + ((state.belowFold && state.belowFold.length) || 0);
    if (el.count.textContent !== String(n)) {
      el.count.textContent = n;

      if (!reduced() && el.count.animate) el.count.animate([{ scale: 1 }, { scale: 1.35, offset: 0.4 }, { scale: 1 }], { duration: 450, easing: 'cubic-bezier(.2, 1.35, .35, 1)' }); // compositor bump, no forced reflow
    }
    // App badge (installed PWA): pending count on the home-screen icon; cleared at 0.
    if (state.loaded && state.badgeN !== n && 'setAppBadge' in navigator) { state.badgeN = n; try { (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch (_) {} }
    const done = state.session.length;
    const frac = done + n ? done / (done + n) : (state.loaded ? 1 : 0);
    el.progress.style.transform = `translateX(${((frac - 1) * 100).toFixed(2)}%)`; // transform, not width: no layout per frame
    // cleared / loading
    if (!state.loaded) { el.stack.append(skeleton()); el.cleared.hidden = true; return; }
    const isCleared = n === 0;
    el.app.classList.toggle('is-cleared', isCleared);
    if (isCleared) renderCleared(false); else el.cleared.hidden = true;
    return top;
  }

  function renderCleared(celebrate) {
    el.cleared.hidden = false;
    const heading = el.cleared.querySelector('h2');
    if (heading) heading.textContent = reduced() ? 'All done' : 'All caught up';
    const list = state.session.length ? state.session.map((e) => ({ card: e.card, gesture: e.gesture, label: e.card.gestures[e.gesture].label, text: e.payload.text, pics: e.photos.length }))
      : (state.todayAnswers || []).map((a) => ({ card: { title: a.cardTitle, source: a.source, emoji: a.builtin ? '🌅' : '' }, gesture: a.gesture, label: a.label, text: a.text, pics: (a.attachments || []).length }));
    $('#clearedSub').textContent = list.length
      ? `You cleared ${list.length} card${list.length > 1 ? 's' : ''}${state.session.length ? '' : ' today'}. ${config.clearedNote || (config.demo ? 'This is a demo, so nothing was saved. Reload for a fresh deck.' : 'Your bots will pick up your answers.')}`
      : 'Nothing waiting on you right now. Enjoy your coffee ☕';
    const chips = $('#summaryChips'); chips.innerHTML = '';
    const snoozed = (x) => x.gesture === 'up' && (x.card.gestures ? x.card.gestures.up.snooze : x.label === 'Later');
    const groups = [
      ['decided', COLORS.right, list.filter((x) => x.gesture !== 'tap3' && !snoozed(x)).length],
      ['back tomorrow', COLORS.up, list.filter(snoozed).length],
      ['replied', COLORS.tap3, list.filter((x) => x.gesture === 'tap3').length],
    ].filter((g) => g[2]);
    groups.forEach(([name, color, c], i) => chips.append(h('span', { class: 's', style: `--c:${color};animation-delay:${0.45 + i * 0.07}s` }, h('b', {}, c), name)));
    const ul = $('#summaryList'); ul.innerHTML = '';
    list.forEach((x, i) => ul.append(h('li', { style: `animation-delay:${0.55 + i * 0.07}s` },
      h('span', { class: 'e' }, x.card.emoji || '•'),
      h('div', { class: 't' }, h('div', {}, x.card.title), h('small', {}, [x.card.source, x.pics ? `📷 ${x.pics}` : '', x.text ? `“${x.text}”` : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'a', style: `--c:${COLORS[x.gesture]}` }, x.gesture === 'tap3' ? 'Replied' : x.label))));
    if (celebrate) { confetti(); burst(); buzz(HAPTIC.cleared); sfx.chime(); }
    showStreak();
  }
  // Streak flame on the cleared screen: read-only GET of the insights summary; hidden unless the streak is 1+ days.
  function showStreak() {
    const box = $('#clearedStreak'); if (!box) return;
    const paint = (d) => {
      const n = d && d.summary && d.summary.clearedStreak; box.hidden = !(n > 0); if (n > 0) $('#clearedStreakN').textContent = `${n}-day streak`;
      // Streak cue only when the pill goes up (remembered per phone), after the clear chime.
      let last = 0; try { last = +localStorage.getItem('md_last_streak') || 0; } catch (_) {}
      if (n > 0 && n !== last) { try { localStorage.setItem('md_last_streak', String(n)); } catch (_) {} if (n > last) setTimeout(() => sfx.cue('streak'), 900); }
    };
    if (config.demo) { box.hidden = true; return; }
    paint(state.insights);
    api('/api/insights').then((d) => { state.insights = d; if (!el.cleared.hidden) paint(d); }).catch(() => {});
  }

  // 401 from /api/*: full-screen "Sign in again" overlay (markup + CSS + form script come from GET /signin, the same
  // page the server shows on a locked page load). The cached deck stays underneath; no spinner, no retry loop.
  function showLocked() {
    if (state.locked) return;
    state.locked = true;
    stopSpinner();
    const fallback = '<!doctype html><style>.md-lock{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:#1b1440;color:#fff;text-align:center;font-family:system-ui,sans-serif;padding:24px}</style><div class="md-lock"><div class="in"><h1>Sign in again</h1><p>Open your private sign-in link (the one ending in <code>?token=…</code>) on this device.</p></div></div>';
    fetch('/signin', { cache: 'no-store', credentials: 'same-origin' }).then((r) => r.ok ? r.text() : fallback).catch(() => fallback).then((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const lock = doc.querySelector('.md-lock'); if (!lock || document.querySelector('.md-lock')) return;
      doc.querySelectorAll('style').forEach((st) => document.head.append(st));
      lock.classList.add('over');
      document.body.append(lock);
      document.documentElement.style.overflow = 'hidden';
      try { sessionStorage.setItem('md_renew_tried', '1'); } catch (_) {}
      doc.querySelectorAll('body script').forEach((sc) => { const n = document.createElement('script'); n.textContent = sc.textContent; document.body.append(n); });
      const ta = lock.querySelector('textarea'); if (ta) ta.focus({ preventScroll: true });
    });
  }
  function stopSpinner() { try { document.querySelectorAll('.spinner,.loading').forEach((n) => n.remove()); } catch (_) {} }

  // ---------- drag physics ----------
  // Pointer Events feed ONE requestAnimationFrame writer: pointermove only records the latest point (no DOM reads or
  // writes), and the frame callback writes transform/opacity, skipping any value that hasn't changed. The card size is
  // measured once per gesture (pointerdown), never per move. Fly-outs run on the compositor (Web Animations), so the
  // answer being recorded and the next card being prepared on the main thread can't stall them.
  let drag = null;
  let topAnim = null;
  let frameReq = 0;
  let cardSize = null; // {w, h} of a card; all cards share the stack's box. Reset on resize.
  window.addEventListener('resize', () => { cardSize = null; }, { passive: true });
  const sizeOf = (node) => cardSize || (cardSize = { w: node.offsetWidth || 1, h: node.offsetHeight || 1 });
  const rubber = (d, limit) => { const a = Math.abs(d); return a <= limit ? d : Math.sign(d) * (limit + (a - limit) * 0.35); };
  function intentFor(dx, dy, w, hgt) {
    const px = Math.abs(dx) / (w * 0.32), py = Math.abs(dy) / (hgt * 0.2);
    if (Math.max(px, py) < 0.06) return { dir: null, p: 0 };
    return px >= py ? { dir: dx > 0 ? 'right' : 'left', p: px } : { dir: dy < 0 ? 'up' : 'down', p: py };
  }
  const intent = (node, dx, dy) => { const s = sizeOf(node); return intentFor(dx, dy, s.w, s.h); };
  function topCardData(node) { return state.deck.find((c) => c.id === node.dataset.id); }
  const actBtn = Object.fromEntries(DIRS.map((d) => [d, document.querySelector(`.act[data-g="${d}"]`)]));
  const actionsBar = $('#actions');
  // "live" = a finger or a gesture animation is driving the UI: the tint and button scale follow 1:1 (no CSS transition
  // restarted on every frame) and the slow background drift holds still, so every frame goes to the card. When it ends
  // they ease back with their normal transitions.
  let isLive = false;
  const bgLoops = [...document.querySelectorAll('.sky .blob, .sky .stars')];
  const live = (on) => {
    if (isLive === on) return; isLive = on;
    actionsBar.classList.toggle('live', on);
    el.tint.style.transition = on ? 'none' : '';
    for (const b of bgLoops) b.style.animationPlayState = on ? 'paused' : '';
  };

  // element refs per card, collected once (buildCard) instead of querySelectorAll on every move
  function fxOf(node) {
    if (node._fx) return node._fx;
    const fx = { stamps: {}, hints: {}, wash: node.querySelector('.card-wash'), edge: node.querySelector('.card-edge'), ring: node.querySelector('.card-ring'), last: restingFx() };
    for (const s of node.querySelectorAll('.stamp')) fx.stamps[s.className.match(/stamp-(\w+)/)[1]] = s;
    for (const hn of node.querySelectorAll('.hint')) fx.hints[hn.className.match(/hint-(\w+)/)[1]] = hn;
    return (node._fx = fx);
  }
  // what a card at rest looks like (CSS defaults): only values that differ from this get written
  const restingFx = () => ({ hint: null, cdir: null, a: 0, bdir: null, bs: 0, rise: 0 });
  const behindOf = (node) => [...el.stack.children].filter((n) => n !== node && n.dataset.id && !n.classList.contains('flying') && +n.dataset.depth > 0);
  const r3 = (v) => Math.round(v * 1000) / 1000;

  function setFeedback(node, dir, p) {
    const fx = fxOf(node), last = fx.last;
    const q = clamp(p), qr = Math.round(q * 100) / 100;
    if (last.card === undefined) last.card = topCardData(node) || null;
    const card = last.card;
    const k = clamp((p - 0.3) / 0.7); // stamp appears at 30% of the commit threshold and is full size at the threshold
    for (const d in fx.stamps) {
      const s = fx.stamps[d], on = d === dir;
      const o = on ? r3(k) : 0, sc = on ? r3(0.6 + 0.4 * k) : 1;
      if ((s._o ?? 0) !== o) { s.style.opacity = o; s._o = o; }
      if ((s._s ?? 1) !== sc) { s.style.scale = sc; s._s = sc; } // individual 'scale' property: no inherited custom property, no subtree restyle
    }
    const hintOn = dir && p > 0.15 ? dir : null;
    if (last.hint !== hintOn) { for (const d in fx.hints) fx.hints[d].classList.toggle('active', d === hintOn); last.hint = hintOn; }
    const cdir = dir && card && !(card.gestures[dir] || {}).disabled ? dir : null;
    if (last.cdir !== cdir) {
      if (cdir) {
        const c = COLORS[cdir];
        const to = { right: 'to right', left: 'to left', up: 'to top', down: 'to bottom' }[cdir];
        fx.wash.style.background = `linear-gradient(${to}, transparent 25%, ${rgba(c, 0.32)} 100%)`;
        fx.ring.style.setProperty('--glow', rgba(c, 0.85));
        el.tint.style.setProperty('--tint', rgba(c, 0.55));
        if (fx.edge) fx.edge.dataset.dir = cdir; // pack v2 direction glow (image per direction; opacity from --pull)
      }
      last.cdir = cdir;
    }
    const a = cdir ? qr : 0;
    if (last.a !== a) { if (fx.edge) fx.edge.style.setProperty('--pull', a); fx.wash.style.opacity = a; fx.ring.style.opacity = a; el.tint.style.opacity = r3(a * 0.8); last.a = a; }
    const bs = dir ? qr : 0;
    if (last.bdir !== dir || last.bs !== bs) {
      for (const d of DIRS) { const t = d === dir ? `scale(${r3(1 + 0.18 * bs)})` : ''; if ((actBtn[d]._t ?? '') !== t) { actBtn[d].style.transform = t; actBtn[d]._t = t; } }
      last.bdir = dir; last.bs = bs;
    }
    // cards behind rise as the top card leaves (transform/opacity only)
    const rise = dir ? qr : 0;
    const par = dir && node._pos ? Math.round(clamp(node._pos.x / 12, -14, 14)) : 0; // parallax: back cards lean the other way
    if (last.rise !== rise || last.par !== par) {
      for (const b of (fx.behind || (fx.behind = behindOf(node)))) {
        const depth = +b.dataset.depth; if (!depth) continue;
        const eff = depth - rise * 0.6;
        b.classList.toggle('dragging', q > 0);
        b.style.transform = q > 0 ? `translate3d(${r3(-par * Math.min(depth, 2) * 0.5)}px, ${r3(eff * 14)}px, 0) scale(${r3(1 - eff * 0.04)})` : '';
        if (depth === 3) b.style.opacity = q > 0 ? r3(q * 0.6) : '';
      }
      last.rise = rise; last.par = par;
    }
    if (dir && p >= 1 && !node._armed) { node._armed = true; buzz(HAPTIC.arm); sfx.cue('arm_tick'); stampSquash(fxOf(node).stamps[dir]); } else if (p < 1) node._armed = false;
  }
  function clearFeedback(node) {
    setFeedback(node, null, 0);
    node.style.boxShadow = '';
    for (const b of el.stack.querySelectorAll('.card')) if (b !== node) { b.classList.remove('dragging'); b.style.transform = ''; b.style.opacity = ''; }
    el.tint.style.opacity = 0;
    const fx = fxOf(node); fx.behind = null; fx.last = restingFx();
  }
  // pack v2 stamp squash: when the stamp locks in at the threshold it lands with squash & stretch (individual 'scale' only)
  function stampSquash(s) {
    if (!s || !s.animate || reduced()) return;
    s.animate([{ scale: '1.18 0.86' }, { scale: '0.94 1.06', offset: 0.4 }, { scale: '1.02 0.98', offset: 0.7 }, { scale: '1' }], { duration: 380, easing: 'cubic-bezier(.05,.7,.1,1)' });
  }
  function place(node, x, y, rot) { node.style.transform = `translate3d(${r3(x)}px, ${r3(y)}px, 0) rotate(${r3(rot)}deg)`; }
  // mid-animation the DOM isn't at rest, so the first frame rewrites everything; at rest only changes are written
  function resetFx(node) { const fx = fxOf(node); fx.last = node._pos ? {} : restingFx(); fx.behind = behindOf(node); }

  function onDown(e) {
    const node = e.currentTarget;
    if (node.dataset.depth !== '0' || node.classList.contains('flying') || state.busy || state.sheetCard || panels.open()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (topAnim) { topAnim.cancel(); topAnim = null; }
    try { node.setPointerCapture(e.pointerId); } catch (_) {}
    const r = node.getBoundingClientRect(); // the one layout read per gesture
    const s = sizeOf(node);
    const now = e.timeStamp || performance.now();
    const cur = node._pos || { x: 0, y: 0 };
    drag = { node, id: e.pointerId, x0: e.clientX - cur.x, y0: e.clientY - cur.y, sx: e.clientX, sy: e.clientY, px: e.clientX, py: e.clientY, t0: now, x: cur.x, y: cur.y, rot: 0, moved: false,
      samples: [{ x: e.clientX, y: e.clientY, t: now }], sign: (e.clientY - r.top) > r.height * 0.55 ? -1 : 1, w: s.w, h: s.h, rect: r };
    resetFx(node);
    node.classList.add('dragging');
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live) { drag.live = true; live(true); } // taps never toggle it
    const pts = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    for (const c of (pts.length ? pts : [e])) drag.samples.push({ x: c.clientX, y: c.clientY, t: c.timeStamp || e.timeStamp || performance.now() });
    const now = drag.samples[drag.samples.length - 1].t;
    while (drag.samples.length > 2 && now - drag.samples[0].t > 100) drag.samples.shift();
    drag.px = e.clientX; drag.py = e.clientY;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 9) drag.moved = true;
    if (!frameReq) frameReq = requestAnimationFrame(dragFrame); // the card follows from the first pixel (no dead zone)
  }
  function follow(d) {
    const rx = rubber(d.px - d.x0, d.w * 0.85), ry = rubber(d.py - d.y0, d.h * 0.42);
    d.x = rx; d.y = ry; d.rot = (rx / d.w) * 17 * d.sign;
  }
  function dragFrame() {
    frameReq = 0;
    const d = drag; if (!d) return;
    follow(d);
    place(d.node, d.x, d.y, d.rot);
    d.node._pos = { x: d.x, y: d.y };
    const it = intentFor(d.x, d.y, d.w, d.h);
    setFeedback(d.node, it.dir, it.p);
  }
  // px per ms over the last ~90 ms; a finger that stopped before lifting has no velocity
  function velocity(samples, upT) {
    if (samples.length < 2) return { x: 0, y: 0 };
    const b = samples[samples.length - 1];
    if (upT && upT - b.t > 80) return { x: 0, y: 0 };
    let a = samples[0];
    for (const s of samples) { if (b.t - s.t <= 90) { a = s; break; } }
    if (a === b) a = samples[samples.length - 2];
    const dt = Math.max(1, b.t - a.t);
    return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (frameReq) { cancelAnimationFrame(frameReq); frameReq = 0; }
    try { d.node.releasePointerCapture(e.pointerId); } catch (_) {}
    const upT = e.timeStamp || performance.now();
    if (!d.moved && upT - d.t0 < 400) {
      d.node.classList.remove('dragging'); d.node._pos = null; d.node.style.transform = ''; clearFeedback(d.node); live(false);
      return handleTap(e, d.node, d.rect);
    }
    follow(d);
    const v = velocity(d.samples, upT);
    const it = intentFor(d.x, d.y, d.w, d.h);
    let dir = null;
    if (it.dir && it.p >= 1) dir = it.dir;
    else {
      const ax = Math.abs(v.x) >= Math.abs(v.y);
      const vel = ax ? v.x : v.y, disp = ax ? d.x : d.y, speed = Math.abs(vel);
      const way = ax ? (d.x > 0 ? 'right' : 'left') : (d.y < 0 ? 'up' : 'down');
      if (speed > 0.4 && Math.abs(disp) > 28 && Math.sign(vel) === Math.sign(disp)) dir = way; // quick flick
      else if (speed > 0.25 && Math.sign(vel) === Math.sign(disp)) {
        // momentum: where the card would coast in ~140 ms; past the threshold counts, like a native swipe
        const pj = intentFor(d.x + v.x * 140, d.y + v.y * 140, d.w, d.h);
        if (pj.dir === way && pj.p >= 1) dir = way;
      }
    }
    state.lastRelease = { v, x: d.x, y: d.y, p: it.p, dir, n: d.samples.length, span: d.samples.length > 1 ? d.samples[d.samples.length - 1].t - d.samples[0].t : 0 };
    const card = topCardData(d.node);
    const g = dir && card ? card.gestures[dir] || {} : {};
    if (dir && card && !g.disabled && g.reply) { springBack(d.node, { x: d.x, y: d.y, rot: d.rot }, v); openSheet(card, { gesture: dir }); } // e.g. "Something's off": explain first
    else if (dir && card && !g.disabled) flyOut(d.node, dir, { x: d.x, y: d.y, rot: d.rot }, v);
    else springBack(d.node, { x: d.x, y: d.y, rot: d.rot }, v);
  }
  function onCancel(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (frameReq) { cancelAnimationFrame(frameReq); frameReq = 0; }
    springBack(d.node, { x: d.x, y: d.y, rot: d.rot }, { x: 0, y: 0 });
  }

  function animate(step) {
    let raf, last = performance.now(), stopped = false;
    const loop = (t) => { if (stopped) return; const dt = Math.min(0.032, Math.max(0, (t - last) / 1000)); last = t; if (step(dt, t) === false) return; raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return { cancel() { stopped = true; cancelAnimationFrame(raf); } };
  }
  // Damped spring solved exactly (frame-rate independent: identical at 60, 90 or 120 Hz). zeta ~0.83: snappy, tiny overshoot.
  const SPRING_K = 640, SPRING_C = 42;
  function springAxis(x0, v0, K = SPRING_K, C = SPRING_C) {
    const w0 = Math.sqrt(K), z = C / (2 * w0), wd = w0 * Math.sqrt(1 - z * z), B = (v0 + z * w0 * x0) / wd;
    return (t) => { const e = Math.exp(-z * w0 * t), c = Math.cos(wd * t), s = Math.sin(wd * t); return [e * (x0 * c + B * s), e * ((B * wd - z * w0 * x0) * c - (x0 * wd + z * w0 * B) * s)]; };
  }
  function springBack(node, from, v) {
    if (reduced()) {
      // Short slide back to rest instead of the damped spring (tilt included).
      node._pos = null;
      node.classList.remove('dragging');
      clearFeedback(node);
      node.classList.add('rm-short');
      requestAnimationFrame(() => { node.style.transform = ''; });
      setTimeout(() => { node.classList.remove('rm-short'); if (!drag) live(false); }, 200);
      return;
    }
    node.classList.add('dragging');
    resetFx(node);
    live(true);
    const sx = springAxis(from.x, v.x * 1000), sy = springAxis(from.y, v.y * 1000), sr = springAxis(from.rot, 0);
    const s = sizeOf(node);
    const t0 = performance.now();
    const anim = animate((dt, now) => {
      const t = Math.max(0, (now - t0) / 1000);
      const [x, vx] = sx(t), [y, vy] = sy(t), [r] = sr(t);
      place(node, x, y, r); node._pos = { x, y };
      const it = intentFor(x, y, s.w, s.h); setFeedback(node, it.dir, it.p);
      if ((Math.abs(x) < 0.4 && Math.abs(y) < 0.4 && Math.abs(vx) + Math.abs(vy) < 12) || t > 1.5) {
        node._pos = null; node.style.transform = ''; node.classList.remove('dragging'); clearFeedback(node); if (topAnim === anim) topAnim = null; if (!drag) live(false); return false;
      }
    });
    topAnim = anim;
  }

  // Run fn right after the next frame is produced (so an animation that was just started gets on screen first).
  // A timer backs it up in case frames aren't being produced (hidden tab), so an answer is never held back.
  let pendingCommits = 0;
  function afterFrame(fn) {
    pendingCommits++;
    let ran = false;
    const run = () => { if (ran) return; ran = true; pendingCommits--; fn(); };
    requestAnimationFrame(() => setTimeout(run, 0));
    setTimeout(run, 150);
  }
  function flyOut(node, dir, from, v, opts = {}) {
    const card = topCardData(node);
    if (!card) return;
    node.classList.add('flying', 'dragging');
    node.style.pointerEvents = 'none';
    setFeedback(node, dir, 1.2);
    sfx.swish(dir);
    promoteSettle(dir);
    let x = from.x, y = from.y, r = from.rot;
    const W = window.innerWidth, H = window.innerHeight;
    const axisX = dir === 'right' || dir === 'left';
    const sgn = dir === 'right' || dir === 'down' ? 1 : -1;
    const along = Math.max(Math.abs(axisX ? v.x : v.y) * 1000, 2600);
    let vx = axisX ? sgn * along : v.x * 600;
    let vy = axisX ? v.y * 600 : sgn * along;
    const vr = axisX ? sgn * 70 : (x >= 0 ? 1 : -1) * 18;
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      node.remove();
      if (drag) { const fx = fxOf(drag.node); fx.last.a = fx.last.bs = undefined; return; } // the card being dragged now owns tint + buttons
      el.tint.style.opacity = 0;
      for (const d of DIRS) { actBtn[d].style.transform = ''; actBtn[d]._t = ''; }
      if (!topAnim) live(false);
    };
    if (reduced()) {
      commit(card, dir, opts.text, opts.photos);
      node.classList.remove('dragging');
      node.classList.add('rm-short');
      const nudge = 28;
      const dx = dir === 'right' ? nudge : dir === 'left' ? -nudge : 0;
      const dy = dir === 'down' ? nudge : dir === 'up' ? -nudge : 0;
      const x = from.x + dx, y = from.y + dy;
      requestAnimationFrame(() => { node.style.opacity = '0'; node.style.transform = `translate3d(${r3(x)}px, ${r3(y)}px, 0)`; });
      setTimeout(finish, 200);
      return;
    }
    // Same physics as before, pre-computed into keyframes at 120 Hz and handed to the compositor.
    const kf = [{ transform: `translate3d(${r3(x)}px, ${r3(y)}px, 0) rotate(${r3(r)}deg)` }];
    const dt = 1 / 120; let t = 0;
    while (t < 1) {
      vx *= 1 + dt * 1.5; vy *= 1 + dt * 1.5;
      x += vx * dt; y += vy * dt; r += vr * dt; t += dt;
      kf.push({ transform: `translate3d(${r3(x)}px, ${r3(y)}px, 0) rotate(${r3(r)}deg)` });
      if (Math.abs(x) > W + 120 || Math.abs(y) > H + 160) break;
    }
    const anim = node.animate(kf, { duration: Math.round(t * 1000), easing: 'linear', fill: 'forwards' });
    anim.onfinish = finish;
    setTimeout(finish, t * 1000 + 600); // safety net (e.g. a background tab)
    afterFrame(() => commit(card, dir, opts.text, opts.photos)); // motion first, then record (optimistic; network syncs after)
  }

  // The next card springs up (CSS transform transition) and settles a 4° tilt with a K=300/C=26 spring. Uses the
  // independent 'rotate' property on the compositor so it never fights the depth transform.
  function promoteSettle(dir) {
    if (reduced()) return;
    const next = el.stack.querySelector('.card[data-depth="1"]:not(.flying)'); if (!next || !next.animate) return;
    const sign = dir === 'left' ? 1 : dir === 'right' ? -1 : (Math.random() < 0.5 ? -1 : 1);
    const sp = springAxis(4 * sign, 0, 300, 26), kf = [];
    for (let t = 0; t <= 0.9; t += 1 / 60) kf.push({ rotate: `${r3(sp(t)[0])}deg` });
    kf.push({ rotate: '0deg' });
    next.animate(kf, { duration: 900, easing: 'linear', delay: 60 });
  }
  // programmatic swipe (buttons / keyboard / sheet quick answers)
  function swipe(dir, opts = {}) {
    const node = el.stack.querySelector('.card[data-depth="0"]:not(.flying)');
    const card = node && topCardData(node);
    if (card && card.divider) return; // the More divider is tapped, not swiped
    if (!card || (card.gestures[dir] || {}).disabled || state.busy) return;
    if (card.gestures[dir].reply && !opts.fromSheet) return openSheet(card, { gesture: dir });
    flash(dir);
    if (reduced()) return flyOut(node, dir, { x: 0, y: 0, rot: 0 }, { x: 0, y: 0 }, opts);
    state.busy = true;
    if (topAnim) { topAnim.cancel(); topAnim = null; }
    node.classList.add('dragging');
    resetFx(node);
    live(true);
    const { w, h: hh } = sizeOf(node);
    const tx = dir === 'right' ? w * 0.42 : dir === 'left' ? -w * 0.42 : 0;
    const ty = dir === 'down' ? hh * 0.26 : dir === 'up' ? -hh * 0.26 : 0;
    let t = 0; const T = 0.15;
    animate((dt) => {
      t = Math.min(T, t + dt); const e = 1 - Math.pow(1 - t / T, 3);
      const x = tx * e, y = ty * e, rot = (x / w) * 17;
      place(node, x, y, rot);
      setFeedback(node, dir, 1.05 * e);
      if (t >= T) {
        state.busy = false;
        flyOut(node, dir, { x, y, rot }, { x: Math.sign(tx) * 1.6, y: Math.sign(ty) * 1.6 }, opts);
        return false;
      }
    });
  }
  // compositor-only "press" pulse (no forced reflow to restart a CSS animation)
  function flash(dir) {
    const b = actBtn[dir]; if (!b || reduced() || !b.animate) return;
    b.animate([{ scale: 1 }, { scale: 1.18, offset: 0.3 }, { scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2, 1.35, .35, 1)' });
  }

  // ---------- triple tap ----------
  // Every tap is handled the moment the finger lifts (ripple + dot right away); nothing waits to see if more taps follow.
  let tapTimer;
  function handleTap(e, node, rect) {
    const now = performance.now();
    state.taps = state.taps.filter((t) => now - t < 700);
    state.taps.push(now);
    const fx = fxOf(node);
    if (!reduced()) {
      const r = rect || node.getBoundingClientRect();
      const rp = h('div', { class: 'tap-ripple', style: `left:${Math.round(e.clientX - r.left)}px;top:${Math.round(e.clientY - r.top)}px` }); node.append(rp); setTimeout(() => rp.remove(), 520);
    }
    const dots = fx.dots || (fx.dots = node.querySelectorAll('.tap-hint .dots i'));
    dots.forEach((d, i) => d.classList.toggle('on', i < state.taps.length));
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => { state.taps = []; dots.forEach((d) => d.classList.remove('on')); }, 720);
    if (state.taps.length >= 3) {
      state.taps = [];
      buzz([10, 50, 10]);
      setTimeout(() => dots.forEach((d) => d.classList.remove('on')), 300);
      openSheet(topCardData(node));
    }
  }

  // ---------- sheet ----------
  // mode = which gesture Save records: 'tap3' (custom reply) or a direction flagged `reply` (e.g. "Something's off").
  function openSheet(card, { gesture = 'tap3', text = '', photos = [] } = {}) {
    sfx.cue('sheet_open');
    if (card && card.divider) return openFold();
    if (!card) return;
    state.sheetCard = card; state.sheetOpenedAt = performance.now();
    const bot = $('#sheetBot'); bot.innerHTML = '';
    const av = avatarFor(card); av.style.setProperty('--accent', card.color || '#7c6cf2');
    bot.append(av,
      h('div', {}, card.source, h('small', {}, card.builtin ? 'Built into Morning Deck' : fmtTime(card.createdAt) + (card.sample ? ' · SAMPLE data' : ''))));
    { const meta = $('#sheetMeta'); if (meta) { meta.innerHTML = ''; const du = dueInfo(card);
      if (du) meta.append(h('div', { class: `due-line sheet-due ${du.cls}` }, h('span', { class: 'due-ico', 'aria-hidden': 'true' }, '⏰'), du.text));
      if (card.stale) meta.append(h('span', { class: 'chip chip-relevant' }, 'Still relevant? Pending 7+ days')); } }
    $('#sheetTitle').textContent = card.title;
    $('#sheetBody').textContent = card.body || '';
    $('#sheetDetails').textContent = card.details || '';
    el.sheetScroll.scrollTop = 0;
    el.reply.value = text;
    clearPhotos();
    for (const p of photos) addPhotoEntry(p);
    setSheetMode(gesture);
    renderVoice(card);
    if (dragReset.sheet) dragReset.sheet();
    el.sheetWrap.classList.remove('closing', 'kb'); el.sheetWrap.hidden = false; el.app.inert = true; // the deck behind the sheet is out of the tab order and the a11y tree
    syncViewport();
    // No auto-focus: the keyboard only opens when the text box is tapped.
  }
  function setSheetMode(gesture) {
    const card = state.sheetCard; if (!card) return;
    state.sheetGesture = card.gestures[gesture] ? gesture : 'tap3';
    const g = card.gestures[state.sheetGesture];
    const quick = $('#sheetQuick'); quick.innerHTML = '';
    for (const d of DIRS) {
      const qg = card.gestures[d]; if (!qg || qg.disabled) continue;
      const on = state.sheetGesture === d;
      const b = h('button', { type: 'button', class: `qbtn${on ? ' on' : ''}`, style: `--c:${COLORS[d]}`, 'aria-pressed': qg.reply ? String(on) : null }, `${{ right: '→', left: '←', up: '↑', down: '↓' }[d]}  ${qg.label}`);
      b.addEventListener('click', () => {
        if (qg.reply) return setSheetMode(on ? 'tap3' : d); // toggle "explain" mode in place
        closeSheet(); setTimeout(() => swipe(d), 260);
      });
      quick.append(b);
    }
    // Triple-tap / Reply on a bot card: make it obvious this is also how to ask the bot a question back.
    const askBot = state.sheetGesture === 'tap3' && !card.builtin;
    const botPrompt = card.rawGestures && card.rawGestures.tap3 && card.rawGestures.tap3.prompt;
    $('#replyLabel').textContent = askBot ? (botPrompt || `Reply or ask ${card.source || 'the bot'} a question`) : g.prompt || (askBot ? `Reply or ask ${card.source || 'the bot'} a question` : state.sheetGesture === 'tap3' ? 'Your reply' : `${g.label}: add a note`);
    el.reply.placeholder = state.sheetGesture === 'tap3' ? (card.builtin ? 'Ideas, bugs, wishes… or just add a photo' : 'Type your answer, or ask for more info…') : 'Optional: what happened?';
    { const note = $('#sheetNote'); if (note) note.textContent = askBot ? `Saving records your reply for ${card.source || 'the bot'} to pick up. Nothing is sent from here.` : 'Saving records your reply. Nothing is sent from here.'; }
    el.sheetWrap.dataset.mode = state.sheetGesture;
    el.sheetWrap.style.setProperty('--mode-c', COLORS[state.sheetGesture]);
    updateSave();
  }
  // ---------- voice (2026-10-22): read aloud (speechSynthesis) + answer by voice (Web Speech API) ----------
  // Voice never records by itself: what was heard is shown with the mapped decision and only "Record" swipes.
  const VOICE_MAP = { right: ['yes', 'yeah', 'yep', 'approve', 'ok', 'okay', 'sure'], left: ['no', 'nope', 'deny', 'reject'],
    up: ['later', 'snooze', 'not now', 'tomorrow'], down: ['skip', 'pass', 'next'] };
  function voiceDir(text) {
    const t = ` ${String(text || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ')} `;
    for (const d of DIRS) if (VOICE_MAP[d].some((w) => t.includes(` ${w} `))) return d;
    return null;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  function stopVoice() { try { window.speechSynthesis && speechSynthesis.cancel(); } catch (_) {} if (state.rec) { try { state.rec.abort(); } catch (_) {} state.rec = null; } }
  function renderVoice(card, msg) {
    const box = $('#sheetVoice'); if (!box) return; box.innerHTML = '';
    if (!card || card.divider) return;
    const row = h('div', { class: 'voice-row' });
    if ('speechSynthesis' in window) {
      const rb = h('button', { type: 'button', class: 'vbtn', id: 'readAloudBtn', 'aria-label': 'Read this card aloud' }, '🔊 Read aloud');
      rb.addEventListener('click', () => {
        if (speechSynthesis.speaking) { speechSynthesis.cancel(); return; }
        const u = new SpeechSynthesisUtterance([card.source, card.title, card.body, card.details].filter(Boolean).join('. '));
        u.lang = 'en-US'; speechSynthesis.speak(u);
      });
      row.append(rb);
    }
    if (SR) {
      const mb = h('button', { type: 'button', class: 'vbtn', id: 'voiceAnswerBtn', 'aria-label': 'Answer by voice' }, '🎙 Answer by voice');
      mb.addEventListener('click', () => listen(card));
      row.append(mb);
    } else row.append(h('span', { class: 'voice-hint' }, 'Voice answers need a browser with speech recognition.'));
    box.append(row);
    const labels = DIRS.filter((d) => card.gestures[d] && !card.gestures[d].disabled).map((d) => `“${VOICE_MAP[d][0]}” = ${card.gestures[d].label}`);
    box.append(h('p', { class: 'voice-hint' }, msg || `Say ${labels.join(' · ')}`));
  }
  function confirmVoice(card, heard, dir) {
    const box = $('#sheetVoice'); if (!box) return; box.innerHTML = '';
    const g = dir && card.gestures[dir];
    if (!g || g.disabled) { renderVoice(card, `Heard “${heard || '…'}”. Try yes, no, later or skip.`); return; }
    const ok = h('button', { type: 'button', class: 'primary-btn', id: 'voiceConfirm' }, `Record “${g.label}”`);
    const no = h('button', { type: 'button', class: 'ghost-btn', id: 'voiceCancel' }, 'Cancel');
    ok.addEventListener('click', () => { closeSheet(); setTimeout(() => swipe(dir), 260); });
    no.addEventListener('click', () => renderVoice(card));
    box.append(h('div', { class: 'voice-confirm', role: 'alertdialog', 'aria-label': 'Confirm voice answer' },
      h('p', {}, 'Heard “', h('b', {}, heard), '” → ', h('b', { style: `color:${COLORS[dir]}` }, `${{ right: '→', left: '←', up: '↑', down: '↓' }[dir]} ${g.label}`)),
      h('p', { class: 'voice-hint' }, 'Nothing is recorded until you tap Record.'), h('div', { class: 'voice-actions' }, no, ok)));
  }
  function listen(card) {
    stopVoice();
    const rec = new SR(); state.rec = rec;
    rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 3;
    renderVoice(card, 'Listening… say yes, no, later or skip.');
    rec.onresult = (e) => {
      const alts = Array.from(e.results[0] || []).map((a) => a.transcript);
      const hit = alts.find((a) => voiceDir(a)) || alts[0] || '';
      state.rec = null; confirmVoice(card, hit.trim(), voiceDir(hit));
    };
    rec.onerror = (e) => { state.rec = null; renderVoice(card, e.error === 'not-allowed' ? 'Microphone permission was denied.' : 'Didn’t catch that. Try again.'); };
    rec.onend = () => { if (state.rec === rec) { state.rec = null; renderVoice(card, 'Didn’t catch that. Try again.'); } };
    try { rec.start(); } catch (_) { renderVoice(card, 'Voice input could not start.'); }
  }
  window.__mdVoice = { voiceDir, confirmVoice: (heard) => state.sheetCard && confirmVoice(state.sheetCard, heard, voiceDir(heard)) };

  function closeSheet() {
    stopVoice();
    if (!state.sheetCard) return;
    state.sheetCard = null;
    el.app.inert = false;
    el.reply.blur();
    const done = () => { if (state.sheetCard) return; /* reopened meanwhile */ el.sheetWrap.hidden = true; el.sheetWrap.classList.remove('closing', 'kb'); state.sheetGesture = 'tap3'; clearPhotos(); };
    if (reduced()) return done();
    el.sheetWrap.classList.add('closing');
    setTimeout(done, 280);
  }
  function updateSave() {
    const card = state.sheetCard;
    const busy = state.photos.some((p) => p.status === 'processing');
    const ready = state.photos.filter((p) => p.status === 'ready').length;
    const hasText = !!el.reply.value.trim();
    const g = card && card.gestures[state.sheetGesture];
    const allowEmpty = state.sheetGesture !== 'tap3';
    el.save.disabled = !card || busy || !(hasText || ready || allowEmpty);
    el.save.textContent = busy ? 'Preparing photos…' : g && state.sheetGesture !== 'tap3' ? `Save · ${g.label}` : card && card.builtin ? 'Save suggestion' : 'Save reply';
    const n = state.photos.length;
    el.photoBtnLabel.textContent = n ? `${n}/${MAX_PHOTOS}` : 'Add photo';
    el.photoBtn.classList.toggle('compact', n > 0);
    el.photoBtn.disabled = n >= MAX_PHOTOS;
  }
  function saveReply() {
    const card = state.sheetCard; const text = el.reply.value.trim();
    if (!card || el.save.disabled) return;
    const gesture = state.sheetGesture;
    const photos = state.photos.filter((p) => p.status === 'ready').map(({ clientUploadId, blob, mime, width, height, name }) => ({ clientUploadId, blob, mime, width, height, name }));
    state.photos = []; // hand blobs to the answer; closeSheet() won't revoke them now
    closeSheet();
    if (gesture !== 'tap3') { setTimeout(() => swipe(gesture, { fromSheet: true, text, photos }), 260); return; }
    const node = el.stack.querySelector(`.card[data-id="${CSS.escape(card.id)}"]`);
    if (!node) return commit(card, 'tap3', text, photos);
    node.classList.add('flying');
    node.style.pointerEvents = 'none';
    const stamp = node.querySelector('.stamp-tap3'); stamp.style.opacity = 1; stamp.style.scale = 1;
    const ring = node.querySelector('.card-ring'); ring.style.setProperty('--glow', rgba(COLORS.tap3, 0.9)); ring.style.opacity = 1;
    node.style.boxShadow = `0 0 60px ${rgba(COLORS.tap3, 0.6)}`;
    commit(card, 'tap3', text, photos);
    if (reduced()) {
      node.classList.add('rm-short');
      requestAnimationFrame(() => { node.style.opacity = '0'; node.style.transform = 'translate3d(0,-24px,0)'; });
      setTimeout(() => node.remove(), 200);
      return;
    }
    node.style.transition = 'transform .55s cubic-bezier(.5,-0.4,.7,.4), opacity .5s ease-in';
    setTimeout(() => { node.style.transform = 'translate3d(0,-120%,0) scale(.7) rotate(-6deg)'; node.style.opacity = 0; }, 260);
    setTimeout(() => node.remove(), 900);
  }

  // ---------- photos (client-side downscale -> WebP/JPEG ~0.85, long side <= 1600px) ----------
  let encodeType;
  function bestType() {
    if (encodeType) return encodeType;
    try { const c = document.createElement('canvas'); c.width = c.height = 2; encodeType = c.toDataURL('image/webp', 0.8).startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'; }
    catch { encodeType = 'image/jpeg'; }
    return encodeType;
  }
  async function decode(file) {
    if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) {} }
    return new Promise((res, rej) => { const url = URL.createObjectURL(file); const img = new Image(); img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 0); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode failed')); }; img.src = url; });
  }
  async function downscale(file) {
    let src;
    try { src = await decode(file); }
    catch (e) {
      // Can't decode here (e.g. HEIC): send the original if it's small enough; the server checks it's a real image.
      if (file.size <= MAX_UPLOAD && /^image\//.test(file.type)) return { blob: file, mime: file.type, width: null, height: null, original: true };
      throw new Error('this photo format can’t be read here');
    }
    const w = src.width || src.naturalWidth, hh = src.height || src.naturalHeight;
    const k = Math.min(1, MAX_EDGE / Math.max(w, hh));
    const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(hh * k));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const type = bestType();
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, W, H);
    if (src.close) src.close();
    const blob = await new Promise((res) => cv.toBlob(res, type, PHOTO_QUALITY));
    cv.width = cv.height = 0;
    if (!blob) throw new Error('couldn’t compress photo');
    if (blob.size > MAX_UPLOAD) throw new Error('photo is still over 8 MB');
    return { blob, mime: blob.type || type, width: W, height: H };
  }
  function addPhotoEntry(p) {
    const entry = { key: uid(), clientUploadId: p.clientUploadId || uid(), status: p.blob ? 'ready' : 'processing', ...p };
    if (entry.blob) entry.url = URL.createObjectURL(entry.blob);
    state.photos.push(entry);
    const close = h('button', { type: 'button', class: 'thumb-x', 'aria-label': 'Remove photo' }, h('span', { 'aria-hidden': 'true' }, '×'));
    const node = h('div', { class: `thumb${entry.status === 'processing' ? ' loading' : ''}`, 'data-key': entry.key }, close);
    if (entry.url) node.style.backgroundImage = `url("${entry.url}")`;
    close.addEventListener('click', (e) => { e.stopPropagation(); removePhoto(entry.key); });
    el.thumbs.append(node);
    requestAnimationFrame(() => { el.thumbs.scrollLeft = el.thumbs.scrollWidth; });
    updateSave();
    return entry;
  }
  function removePhoto(key) {
    const i = state.photos.findIndex((p) => p.key === key); if (i < 0) return;
    const [p] = state.photos.splice(i, 1);
    const node = el.thumbs.querySelector(`[data-key="${key}"]`);
    if (node) { node.classList.add('leaving'); setTimeout(() => node.remove(), reduced() ? 0 : 220); }
    if (p.url) setTimeout(() => URL.revokeObjectURL(p.url), 400);
    buzz(10); updateSave();
  }
  function clearPhotos() {
    for (const p of state.photos) if (p.url) URL.revokeObjectURL(p.url);
    state.photos = []; el.thumbs.innerHTML = ''; el.photoInput.value = ''; updateSave();
  }
  async function onPhotosPicked() {
    const files = [...el.photoInput.files]; el.photoInput.value = '';
    if (!files.length || !state.sheetCard) return;
    const room = MAX_PHOTOS - state.photos.length;
    if (files.length > room) toast(`Up to ${MAX_PHOTOS} photos per reply · added ${Math.max(0, room)}`, COLORS.up, 2600);
    const card = state.sheetCard;
    await Promise.all(files.slice(0, Math.max(0, room)).map(async (file) => {
      const entry = addPhotoEntry({ name: file.name });
      try {
        const out = await downscale(file);
        if (state.sheetCard !== card || !state.photos.includes(entry)) return;
        Object.assign(entry, out, { status: 'ready', url: URL.createObjectURL(out.blob) });
        const node = el.thumbs.querySelector(`[data-key="${entry.key}"]`);
        if (node) { node.classList.remove('loading'); node.style.backgroundImage = `url("${entry.url}")`; node.classList.add('ready'); }
      } catch (e) {
        toast(`Couldn’t add ${file.name || 'photo'}: ${e.message}`, COLORS.left, 3200);
        removePhoto(entry.key);
      }
      updateSave();
    }));
  }

  // ---------- keyboard / visual viewport ----------
  // Pin the sheet to the *visible* area: with interactive-widget=resizes-content the layout viewport shrinks for the
  // keyboard; on browsers that overlay it instead, bottom offset = innerHeight - visualViewport.height - offsetTop.
  const vv = window.visualViewport;
  const tallest = {};
  function syncViewport() {
    const ih = window.innerHeight, vh = vv ? vv.height : ih, top = vv ? vv.offsetTop : 0;
    const kb = Math.max(0, Math.round(ih - vh - top));
    const wkey = Math.round(window.innerWidth);
    tallest[wkey] = Math.max(tallest[wkey] || 0, vh + kb);
    const rs = document.documentElement.style;
    rs.setProperty('--vvh', `${Math.round(vh)}px`); rs.setProperty('--kb', `${kb}px`);
    const typing = document.activeElement === el.reply;
    const kbOpen = !!state.sheetCard && (kb > 60 || (typing && vh < tallest[wkey] * 0.8));
    el.sheetWrap.classList.toggle('kb', kbOpen);
    if (kbOpen && typing) keepInputVisible();
  }
  let keepRaf;
  function keepInputVisible() {
    cancelAnimationFrame(keepRaf);
    keepRaf = requestAnimationFrame(() => { try { el.reply.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {} });
  }
  if (vv) { vv.addEventListener('resize', syncViewport); vv.addEventListener('scroll', syncViewport); }
  window.addEventListener('resize', syncViewport);
  el.reply.addEventListener('focus', () => { syncViewport(); keepInputVisible(); [120, 320, 650].forEach((t) => setTimeout(() => { syncViewport(); keepInputVisible(); }, t)); });
  el.reply.addEventListener('blur', () => setTimeout(syncViewport, 60));

  // ---------- commit / undo ----------
  function commit(card, gesture, text, photos = []) {
    const idx = state.deck.findIndex((c) => c.id === card.id);
    if (idx < 0) return;
    state.deck.splice(idx, 1);
    const g = card.gestures[gesture] || {};
    const payload = { cardId: card.id, gesture, value: g.value, answeredAt: new Date().toISOString(), clientAnswerId: uid() };
    if (text) payload.text = text;
    const entry = { card, gesture, payload, photos, answerId: null, queued: false };
    state.history.push(entry); state.session.push(entry);
    const pics = photos.length ? ` · ${photos.length} photo${photos.length > 1 ? 's' : ''}` : '';
    const label = gesture === 'tap3' ? (card.builtin ? 'Thanks! Suggestion saved' : 'Reply saved') : card.builtin && gesture === 'right' ? 'Love it · thanks!' : g.label;
    toast(`${label}${card.builtin ? '' : ` · ${card.source}`}${pics}${gesture === 'up' && (card.gestures.up || {}).snooze !== false ? (config.snoozeNote != null ? config.snoozeNote : ' · back tomorrow 6 AM') : ''}`, COLORS[gesture], 4000, { label: 'Undo', aria: `Undo answer to ${card.title}`, run: () => { if (state.history[state.history.length - 1] === entry) undo(); } });
    buzz(HAPTIC[gesture] || HAPTIC.right); sfx.thunk(gesture); // distinct feel per answer
    // Optimistic: the card is already gone on screen; the network catches up. If this card's undo is still syncing,
    // wait for it so the server sees undo -> new answer in order.
    const send = () => (photos.length ? sendAnswer(payload, photos) : api('/api/answers', { method: 'POST', body: JSON.stringify(payload) }));
    const after = syncChain.get(card.id);
    entry.promise = (after ? after.then(send, send) : send())
      .then((r) => { entry.answerId = r.answer.id; })
      .catch(async (e) => {
        if (e.status === 401) return;
        if (!photos.length) {
          if (transient(e)) { entry.queued = true; setOutbox([...outbox(), payload]); setStatus('Offline · answers will sync when you reconnect'); }
          else { toast(`Couldn't record: ${e.message}`, COLORS.left); sfx.cue('error_soft'); }
          return;
        }
        if (transient(e)) {
          // Keep the reply AND its photos on the phone (IndexedDB) and sync when back online.
          try {
            await idb.put({ id: payload.clientAnswerId, payload, photos, queuedAt: new Date().toISOString() });
            entry.queued = true;
            toast(`No connection · reply + ${photos.length} photo${photos.length > 1 ? 's' : ''} saved on this phone, will sync`, COLORS.up, 3600);
            setStatus(`Offline · reply with ${photos.length} photo${photos.length > 1 ? 's' : ''} waiting to sync`);
            clearTimeout(retryTimer); retryTimer = setTimeout(flushOutbox, 15000);
            return;
          } catch (_) { /* no IndexedDB: fall through and give the reply back */ }
        }
        // Couldn't upload and couldn't queue: put the card back with the text + photos so nothing is lost.
        toast(`Couldn't upload photos: ${e.message}. Your reply is back, try again.`, COLORS.left, 4200); sfx.cue('error_soft');
        state.history = state.history.filter((x) => x !== entry); state.session = state.session.filter((x) => x !== entry);
        if (!state.deck.some((c) => c.id === card.id)) state.deck.unshift(card);
        el.cleared.hidden = true; el.app.classList.remove('is-cleared');
        render();
        if (!state.sheetCard) openSheet(card, { gesture, text: text || '', photos });
      });
    render({ lazy: true });
    if (!state.deck.length) setTimeout(() => { if (!state.deck.length) renderCleared(true); }, 260);
  }

  // Optimistic undo: the card comes back immediately; the server is told afterwards (in order, after the answer itself
  // has been sent). If the server refuses, the card goes away again and the answer stays in the history.
  const syncChain = new Map(); // cardId -> pending undo sync
  let undoQueue = Promise.resolve();
  async function syncUndo(entry) {
    try { await entry.promise; } catch (_) {}
    try {
      if (entry.queued && entry.photos.length) await idb.del(entry.payload.clientAnswerId);
      else if (entry.queued && outbox().some((p) => p.clientAnswerId === entry.payload.clientAnswerId)) setOutbox(outbox().filter((p) => p.clientAnswerId !== entry.payload.clientAnswerId));
      else if (entry.answerId) await api('/api/answers/undo', { method: 'POST', body: JSON.stringify({ answerId: entry.answerId }) });
    } catch (e) { if (e.status) throw e; }
  }
  async function undo() {
    const entry = state.history.pop();
    if (!entry) return;
    state.session = state.session.filter((x) => x !== entry);
    if (!state.deck.some((c) => c.id === entry.card.id)) state.deck.unshift(entry.card);
    el.cleared.hidden = true;
    el.app.classList.remove('is-cleared');
    render();
    const node = el.stack.querySelector(`.card[data-id="${CSS.escape(entry.card.id)}"]`);
    if (node && !reduced()) {
      const W = window.innerWidth, H = window.innerHeight;
      const from = { right: [W, 0, 30], left: [-W, 0, -30], up: [0, -H, 0], down: [0, H, 0], tap3: [0, -H * 0.6, -6] }[entry.gesture];
      node.dataset.depth = '0'; node.style.setProperty('--depth', 0);
      place(node, from[0], from[1], from[2]); node.classList.add('dragging');
      springBack(node, { x: from[0], y: from[1], rot: from[2] }, { x: 0, y: 0 });
    }
    toast(`Undone · ${entry.card.source}`, COLORS.undo); sfx.cue('undo');
    buzz(HAPTIC.undo);
    const sync = undoQueue = undoQueue.catch(() => {}).then(() => syncUndo(entry));
    syncChain.set(entry.card.id, sync);
    try { await sync; }
    catch (e) {
      toast(`Couldn't undo: ${e.message}`, COLORS.left);
      if (!state.history.some((x) => x.card.id === entry.card.id)) { // not answered again meanwhile: put things back
        state.deck = state.deck.filter((c) => c.id !== entry.card.id);
        state.history.push(entry); state.session.push(entry);
        render();
        if (!state.deck.length) renderCleared(false);
      }
    } finally { if (syncChain.get(entry.card.id) === sync) syncChain.delete(entry.card.id); }
  }

  // ---------- confetti ----------
  // Short burst (~2 s): full-canvas clear every frame in device pixels (identity transform), fade over the last 400 ms,
  // then stop the loop and hide the canvas so the summary underneath is clean and tappable. Canvas is pointer-events:none.
  // Light: ~130 pieces, canvas capped at 1.5x pixels, one setTransform per piece (no save/restore), batched by colour.
  let confettiRun = null;
  // pack v2 confetti burst (self-animating SVG: hit flash + particles) at the sun; restarted by re-setting src
  function burst() {
    const b = $('#fxBurst'); if (!b) return;
    if (reduced()) { b.hidden = true; return; }
    b.hidden = false; b.src = '/assets/v2/confetti-burst.svg?' + Date.now();
    clearTimeout(burst._t); burst._t = setTimeout(() => { b.hidden = true; }, 1400);
  }
  function confetti() {
    if (reduced()) {
      const cv = $('#confetti');
      if (cv) { cv.hidden = true; cv.width = 0; cv.height = 0; }
      return;
    }
    if (confettiRun) confettiRun.stop();
    const cv = $('#confetti'); const ctx = cv.getContext('2d');
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const W = window.innerWidth, H = window.innerHeight;
    cv.hidden = false;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const DURATION = 2.0, FADE = 0.4;
    const palette = ['#ffd27a', '#ff8c5a', '#ff5f8f', '#19c37d', '#38b6ff', '#8b7cf6', '#ffffff'];
    const parts = [];
    const burst = (x, y, n, ang, spread, spd) => { for (let i = 0; i < n; i++) { const a = ang + (Math.random() - 0.5) * spread; const sp = spd * (0.55 + Math.random() * 0.6); parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 12, w: 6 + Math.random() * 7, h: 4 + Math.random() * 6, c: (Math.random() * palette.length) | 0, round: Math.random() < 0.3 }); } };
    burst(0, H * 0.75, 48, -Math.PI / 3, 0.9, 1050);
    burst(W, H * 0.75, 48, -Math.PI * 2 / 3, 0.9, 1050);
    burst(W / 2, H * 0.35, 36, -Math.PI / 2, Math.PI * 2, 560);
    parts.sort((p, q) => p.c - q.c); // fewer fillStyle switches
    const wipe = () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, cv.width, cv.height); };
    const t0 = performance.now();
    let stopped = false, safety;
    const stop = () => {
      if (stopped) return; stopped = true;
      anim.cancel(); clearTimeout(safety); wipe();
      cv.width = 0; cv.height = 0; cv.hidden = true; // release the bitmap; nothing can linger on screen
      if (confettiRun && confettiRun.stop === stop) confettiRun = null;
    };
    const anim = animate((dt) => {
      const t = (performance.now() - t0) / 1000; // wall clock, so slow phones still finish on time
      if (t >= DURATION) { stop(); return false; }
      wipe();
      ctx.globalAlpha = clamp((DURATION - t) / FADE);
      let fill = -1;
      for (const p of parts) {
        p.vy += 1500 * dt; p.vx *= 1 - 0.9 * dt; p.vy *= 1 - 0.4 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt;
        if (p.y > H + 40) continue;
        if (p.c !== fill) { fill = p.c; ctx.fillStyle = palette[fill]; }
        const c = Math.cos(p.r) * dpr, s = Math.sin(p.r) * dpr;
        if (p.round) { ctx.setTransform(c, s, -s, c, p.x * dpr, p.y * dpr); ctx.beginPath(); ctx.arc(0, 0, p.w / 2.4, 0, Math.PI * 2); ctx.fill(); }
        else { const k = Math.max(0.15, Math.abs(Math.cos(p.r * 2))); ctx.setTransform(c, s, -s * k, c * k, p.x * dpr, p.y * dpr); ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); }
      }
    });
    safety = setTimeout(stop, DURATION * 1000 + 500); // even if rAF is throttled (background tab), clean up
    confettiRun = { stop };
    return confettiRun;
  }

  // ---------- wiring ----------
  document.querySelectorAll('.act[data-g]').forEach((b) => b.addEventListener('click', () => {
    const g = b.dataset.g;
    if (state.deck[0] && state.deck[0].divider) return openFold();
    if (g === 'tap3') return openSheet(state.deck[0]);
    swipe(g);
  }));
  el.undo.addEventListener('click', undo);
  $('#refreshBtn').addEventListener('click', () => { state.session = []; state.history = []; loadDeck({ initial: true }); });
  $('#sheetCancel').addEventListener('click', closeSheet);
  $('#sheetBackdrop').addEventListener('click', () => { if (performance.now() - state.sheetOpenedAt > 450) closeSheet(); });
  el.reply.addEventListener('input', updateSave);
  el.photoBtn.addEventListener('click', () => { if (state.photos.length < MAX_PHOTOS) el.photoInput.click(); });
  el.photoInput.addEventListener('change', onPhotosPicked);
  el.status.addEventListener('click', () => flushOutbox().then((n) => { if (!n) toast('All synced', COLORS.right); }));
  el.save.addEventListener('click', saveReply);
  el.reply.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); saveReply(); } });
  document.addEventListener('keydown', (e) => {
    if (state.sheetCard) { if (e.key === 'Escape') closeSheet(); return; }
    if (panels.open()) { if (e.key === 'Escape') panels.closeTop(); return; }
    if (e.target.closest && e.target.closest('textarea,input')) return;
    if (e.isComposing || e.keyCode === 229) return; // IME composition: never treat its keys as deck shortcuts
    const map = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down' };
    if (map[e.key]) { e.preventDefault(); swipe(map[e.key]); }
    else if (e.key === 'Enter' || e.key === 'r') { e.preventDefault(); openSheet(state.deck[0]); }
    else if (e.key === 'u' || e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key === 'z')) { e.preventDefault(); undo(); }
  });
  // The phone link drops often: say so at once, and that swipes still count (they wait on this phone).
  const OFFLINE_MSG = 'Offline · keep swiping, answers wait on this phone and sync when you reconnect';
  window.addEventListener('offline', () => { if (!el.status.textContent || el.status.textContent.startsWith('Offline')) setStatus(OFFLINE_MSG); });
  window.addEventListener('online', () => { if (el.status.textContent === OFFLINE_MSG) setStatus(''); flushOutbox(); });
  if (navigator.onLine === false) setStatus(OFFLINE_MSG);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || state.locked) return;
    flushOutbox();
    if (state.loaded && !state.deck.length) loadDeck();
  });

  // ---------- install (Add to home screen) ----------
  // Chrome fires beforeinstallprompt when the app is installable: keep it and offer a header pill that calls prompt().
  // If it never fires (in-app browser, already installed, Chrome's own heuristics), offer a small "Install" help sheet.
  const displayMode = () => ['fullscreen', 'standalone', 'minimal-ui', 'window-controls-overlay'].find((m) => matchMedia(`(display-mode: ${m})`).matches) || 'browser';
  const isStandalone = () => displayMode() !== 'browser' || navigator.standalone === true;
  const install = { deferred: null, bipFired: false, installed: false };
  function diag(event, extra = {}) {
    if (STATIC_DEMO || LOCAL_API) return; // no backend on the static demo or the friends app
    const body = { ua: navigator.userAgent, displayMode: displayMode(), bipFired: install.bipFired, swControlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
      standalone: isStandalone(), installed: install.installed, bipSupported: 'BeforeInstallPromptEvent' in window, secs: Math.round(performance.now() / 1000),
      ts: new Date().toISOString(), event, path: location.pathname, ...extra };
    fetch('/api/diag', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }
  const installBtn = $('#installBtn'), installWrap = $('#installWrap');
  function showInstall(mode) {
    if (install.installed || isStandalone()) { installBtn.hidden = true; return; }
    installBtn.dataset.mode = mode;
    installBtn.querySelector('span').textContent = mode === 'prompt' ? 'Install app' : 'Install';
    installBtn.setAttribute('aria-label', mode === 'prompt' ? 'Install app: Morning Deck' : 'Install: how to add Morning Deck to your home screen'); // label starts with the visible text (WCAG 2.5.3)
    installBtn.hidden = false;
  }
  const openInstallHelp = () => { dragReset.install && dragReset.install(); installWrap.hidden = false; $('#installDone').focus({ preventScroll: true }); };
  const closeInstallHelp = () => { installWrap.hidden = true; };

  // ---------- swipe down to dismiss (every bottom sheet) ----------
  // The sheet follows the finger via transform (one rAF write per frame, no layout reads while moving). It starts from the
  // grabber anytime, or from the sheet body when its scroll area is at the top. Release past ~25% of the sheet height or
  // with a fast downward flick closes it; otherwise it springs back. Text fields, buttons and links keep their own taps.
  function sheetDrag(wrap, sheet, backdrop, scroller, isOpen, close) {
    let d = null, raf = 0, justDragged = 0;
    const write = () => { raf = 0; if (!d) return; sheet.style.transform = `translate3d(0,${d.y}px,0)`; backdrop.style.opacity = String(Math.max(0, 1 - d.y / d.h)); };
    const reset = () => { d = null; if (raf) cancelAnimationFrame(raf); raf = 0; sheet.style.transform = sheet.style.transition = sheet.style.animation = ''; backdrop.style.opacity = backdrop.style.transition = ''; wrap.classList.remove('dragging'); };
    sheet.addEventListener('pointerdown', (e) => {
      if (!isOpen() || d || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const handle = !!e.target.closest('.grabber');
      if (!handle && e.target.closest('textarea,input,select,button,a,label,[contenteditable]')) return;
      if (!handle && scroller && scroller.contains(e.target) && scroller.scrollTop > 0) return; // content scrolled: let it scroll
      d = { id: e.pointerId, x0: e.clientX, y0: e.clientY, y: 0, h: 0, on: false, handle, s: [[e.timeStamp, 0]] };
    });
    sheet.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.y0, dx = e.clientX - d.x0;
      if (!d.on) {
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        if (dy <= 0 || Math.abs(dx) > dy) { d = null; return; } // upward / sideways: not ours (normal scrolling)
        d.on = true; d.y0 = e.clientY; d.h = sheet.offsetHeight || 1; // the only layout read, once per gesture
        try { sheet.setPointerCapture(e.pointerId); } catch (_) {}
        sheet.style.animation = 'none'; sheet.style.transition = 'none'; backdrop.style.transition = 'none'; wrap.classList.add('dragging');
      }
      d.y = Math.max(0, e.clientY - d.y0);
      d.s.push([e.timeStamp, d.y]); if (d.s.length > 5) d.s.shift();
      if (!raf) raf = requestAnimationFrame(write);
    });
    const end = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const g = d; d = null; if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (!g.on) return;
      justDragged = performance.now(); wrap.classList.remove('dragging');
      const [t0, y0] = g.s[0], [t1, y1] = g.s[g.s.length - 1];
      const v = t1 > t0 ? (y1 - y0) / (t1 - t0) : 0; // px/ms over the last few samples
      sheet.style.transform = `translate3d(0,${g.y}px,0)`;
      if (e.type !== 'pointercancel' && (g.y > g.h * 0.25 || (v > 0.5 && g.y > 24))) {
        sheet.style.transition = backdrop.style.transition = ''; sheet.style.animation = ''; // closing animation runs from here
        close();
      } else {
        backdrop.style.transition = 'opacity .3s ease-out'; backdrop.style.opacity = '';
        sheet.style.transition = 'transform .38s cubic-bezier(.2,1.3,.4,1)'; sheet.style.transform = '';
        setTimeout(() => { if (!d && !sheet.style.transform) sheet.style.transition = backdrop.style.transition = ''; }, 420);
      }
    };
    sheet.addEventListener('pointerup', end); sheet.addEventListener('pointercancel', end);
    // A candidate gesture claims the very first downward touchmove, before the browser commits to an overscroll.
    // Chrome only treats these as blocking from a document-level listener here, so it is attached only while this
    // sheet is shown (card swipes keep their non-blocking touch path).
    const onTouchMove = (e) => {
      if (!d || !e.cancelable) return;
      const t = e.touches[0]; const dy = t ? t.clientY - d.y0 : 0, dx = t ? t.clientX - d.x0 : 0;
      if (d.on || (dy > 0 && dy >= Math.abs(dx))) e.preventDefault();
    };
    const noop = () => {};
    const syncTouch = () => {
      const m = wrap.hidden ? 'removeEventListener' : 'addEventListener';
      document[m]('touchstart', noop, { passive: false }); document[m]('touchmove', onTouchMove, { passive: false });
    };
    new MutationObserver(syncTouch).observe(wrap, { attributes: true, attributeFilter: ['hidden'] }); syncTouch();
    wrap.addEventListener('click', (e) => { if (performance.now() - justDragged < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
    return reset;
  }
  dragReset.install = sheetDrag(installWrap, installWrap.querySelector('.install-sheet'), $('#installBackdrop'), null, () => !installWrap.hidden, closeInstallHelp);
  dragReset.sheet = sheetDrag(el.sheetWrap, $('#sheet'), $('#sheetBackdrop'), el.sheetScroll, () => !!state.sheetCard, closeSheet);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); install.deferred = e;
    const first = !install.bipFired; install.bipFired = true; showInstall('prompt');
    if (first && install.loadSent) diag('bip-late');
  });
  window.addEventListener('appinstalled', () => {
    install.installed = true; install.deferred = null; installBtn.hidden = true; closeInstallHelp();
    toast('Installed! Morning Deck is on your home screen', COLORS.right, 2800); diag('appinstalled');
  });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', () => { if (isStandalone()) installBtn.hidden = true; });
  installBtn.addEventListener('click', async () => {
    const ev = install.deferred;
    if (!ev) { openInstallHelp(); diag('help-opened'); return; }
    install.deferred = null; // a prompt event can only be used once
    try {
      ev.prompt();
      const { outcome } = await ev.userChoice;
      diag('prompt', { outcome });
      if (outcome === 'accepted') { installBtn.hidden = true; toast('Installing Morning Deck…', COLORS.right, 2400); }
      else { toast('No problem. You can install it later from here or the ⋮ menu', '#fff', 2800); showInstall('help'); }
    } catch (err) { diag('prompt-error', { outcome: 'error' }); showInstall('help'); openInstallHelp(); }
  });
  $('#installDone').addEventListener('click', closeInstallHelp);
  $('#installBackdrop').addEventListener('click', closeInstallHelp);
  setTimeout(() => {
    if (!install.bipFired && !isStandalone() && !state.locked) showInstall('help');
    install.loadSent = true; if (!state.locked) diag('load');
  }, 4000);
  // Chrome may only fire beforeinstallprompt after ~30s of engagement: report again at 45s if the page is still open
  setTimeout(() => { if (!state.locked && !document.hidden && !install.bipFired && !isStandalone()) diag('t45'); }, 45000);


  // ---------- settings: theme, Notify me, History ----------
  const THEME_KEY = 'md_theme';
  function applyTheme(t) {
    const light = t === 'light';
    if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = light ? '#f6e9f2' : '#1d1442';
    let scheme = document.querySelector('meta[name="color-scheme"]');
    if (!scheme) { scheme = document.createElement('meta'); scheme.setAttribute('name', 'color-scheme'); document.head.prepend(scheme); }
    scheme.content = light ? 'light' : 'dark';
    document.querySelectorAll('[data-theme-opt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeOpt === (light ? 'light' : 'dark'))));
  }
  const currentTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  document.querySelectorAll('[data-theme-opt]').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.themeOpt; try { localStorage.setItem(THEME_KEY, t); } catch (_) {}
    if (document.startViewTransition && !reduced() && t !== currentTheme()) document.startViewTransition(() => applyTheme(t)); else applyTheme(t);
  }));
  applyTheme(currentTheme());
  for (const [k, id] of [['sound', 'soundToggle'], ['ambient', 'ambientToggle'], ['haptics', 'hapticsToggle'], ['reduceFx', 'reduceFxToggle']]) {
    const box = document.getElementById(id); if (!box) continue;
    box.checked = prefs[k];
    box.addEventListener('change', () => {
      prefs[k] = box.checked; try { localStorage.setItem(PREF[k], box.checked ? '1' : '0'); } catch (_) {}
      if (k === 'sound' && box.checked) { sfx.unlock(); sfx.thunk('right'); }
      if ((k === 'sound' || k === 'ambient') && !box.checked) sfx.stopBed();
      if (k === 'ambient' && box.checked && prefs.sound && state.loaded) { sfx.unlock(); sfx.startBed(); }
      if (k === 'haptics' && box.checked) buzz(HAPTIC.arm);
      document.documentElement.classList.toggle('reduce-fx', prefs.reduceFx);
    });
  }
  document.documentElement.classList.toggle('reduce-fx', prefs.reduceFx);

  const panels = {
    settings: $('#settingsWrap'), history: $('#historyWrap'), insights: $('#insightsWrap'), recap: $('#recapWrap'), waiting: $('#waitingWrap'),
    // Null-safe: Morning Deck for Friends reuses this app.js without the history/insights/recap/waiting/settings panels.
    open() { return [this.settings, this.history, this.insights, this.recap, this.waiting].some((p) => p && !p.hidden); },
    show(name) { const p = this[name]; if (!p) return; p.hidden = false; const x = p.querySelector('.panel-x'); if (x) x.focus({ preventScroll: true }); },
    close(name) { const p = this[name]; if (p) p.hidden = true; },
    closeTop() { if (this.waiting && !this.waiting.hidden) this.close('waiting'); else if (this.recap && !this.recap.hidden) this.close('recap'); else if (this.insights && !this.insights.hidden) this.close('insights'); else if (this.history && !this.history.hidden) this.close('history'); else this.close('settings'); },
  };
  document.querySelectorAll('[data-close]').forEach((n) => n.addEventListener('click', () => panels.close(n.dataset.close)));
  const onClick = (sel, fn) => { const n = $(sel); if (n) n.addEventListener('click', fn); };
  // Friends has #settingsBtn but its own settings UI; only bind the shared panel when #settingsWrap exists.
  onClick('#settingsBtn', () => { if (!panels.settings) return; panels.show('settings'); refreshNotify(); });
  onClick('#historyBtn', () => { panels.show('history'); loadHistory(); });
  onClick('#insightsBtn', () => { panels.show('insights'); loadInsights(); });
  onClick('#insightsRowBtn', () => { panels.show('insights'); loadInsights(); });
  const openRecap = () => { panels.show('recap'); loadRecap(); };
  onClick('#recapRowBtn', openRecap);
  onClick('#tileRecap', openRecap);
  if (panels.recap && new URLSearchParams(location.search).get('view') === 'recap') setTimeout(openRecap, 0); // manifest shortcut
  const openWaiting = () => { panels.show('waiting'); loadWaiting(); };
  onClick('#waitingRowBtn', openWaiting);
  if (panels.waiting && new URLSearchParams(location.search).get('view') === 'waiting') setTimeout(openWaiting, 0);

  // ---------- Insights: GET /api/insights (read-only). Hand-built SVG, no chart library. ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); for (const k of kids) if (k != null) n.append(k.nodeType ? k : document.createTextNode(String(k))); return n; };
  const SERIES = [['answered', COLORS.right, 'Answered'], ['skipped', COLORS.down, 'Skipped'], ['snoozed', COLORS.up, 'Snoozed'], ['new', COLORS.tap3, 'New']];
  const shortDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
  function dueText(r, now = Date.now()) {
    if (!r.expiresAt) return 'No due date';
    const ms = Date.parse(r.expiresAt) - now, d = new Date(r.expiresAt);
    const when = d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) + ' ET';
    if (ms <= 0) { const hrs = Math.round(-ms / 3600e3); return `Overdue ${hrs < 24 ? hrs + 'h' : Math.round(hrs / 24) + 'd'} · ${when}`; }
    if (ms < 48 * 3600e3) return `Due in ${Math.max(1, Math.round(ms / 3600e3))}h · ${when}`;
    return `Due ${when}`;
  }
  function dayChart(series) {
    const W = 340, H = 132, pad = 18, bw = (W - 8) / series.length, max = Math.max(1, ...series.map((d) => d.answered + d.skipped + d.snoozed + d.new));
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'ins-chart', role: 'img', 'aria-label': 'Cards per day, last 14 days' });
    const defs = sv('defs', {}, sv('pattern', { id: 'insHatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, sv('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'ins-hatch' })));
    svg.append(defs, sv('line', { x1: 0, x2: W, y1: H - pad, y2: H - pad, class: 'ins-axis' }));
    series.forEach((d, i) => {
      const x = 4 + i * bw + 2, w = bw - 4;
      if (!d.covered) { svg.append(sv('rect', { x, y: 8, width: w, height: H - pad - 8, rx: 3, fill: 'url(#insHatch)', class: 'ins-nodata' }, sv('title', {}, `${d.date}: no records`))); }
      else {
        let y = H - pad;
        for (const [k, c] of SERIES) { const v = d[k]; if (!v) continue; const hgt = (v / max) * (H - pad - 14); y -= hgt; svg.append(sv('rect', { x, y, width: w, height: Math.max(1.5, hgt), rx: 2, fill: c }, sv('title', {}, `${d.date}: ${v} ${k}`))); }
        if (y === H - pad) svg.append(sv('rect', { x, y: H - pad - 2, width: w, height: 2, rx: 1, class: 'ins-zero' }));
      }
      if (i % 2 === series.length % 2 || i === series.length - 1) svg.append(sv('text', { x: x + w / 2, y: H - 4, 'text-anchor': 'middle', class: 'ins-tick' }, i === series.length - 1 ? 'Today' : shortDay(d.date)));
    });
    return svg;
  }
  function strip(cells) {
    const shown = cells.slice(-14), n = shown.length;
    const svg = sv('svg', { viewBox: `0 0 ${n * 7} 8`, class: 'ins-strip', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    shown.forEach((c, i) => svg.append(sv('rect', { x: i * 7, y: 0, width: 6, height: 8, rx: 1.5, class: c == null ? 's-na' : c === 2 ? 's-hot' : c === 1 ? 's-on' : 's-off' })));
    return svg;
  }
  function jumpToCard(id) {
    const i = state.deck.findIndex((c) => c.id === id);
    if (i < 0) return false;
    const [c] = state.deck.splice(i, 1); state.deck.unshift(c);
    panels.close('insights'); panels.close('settings'); render(); toast(`Jumped to: ${c.title.slice(0, 40)}`, '#fff', 1600);
    return true;
  }
  function insRow(r, maxScore) {
    const li = h('li', { class: `ins-row${r.overdue ? ' is-overdue' : r.dueSoon ? ' is-soon' : ''}`, 'data-card': r.id, tabindex: '0', role: 'button', 'aria-expanded': 'false' },
      h('div', { class: 'ins-row-top' },
        h('span', { class: 'ins-emoji', style: `--accent:${r.color || '#7c6cf2'}` }, r.emoji || '🤖'),
        h('div', { class: 'ins-row-main' },
          h('div', { class: 'ins-row-title' }, r.title),
          h('div', { class: 'ins-row-meta' }, h('span', { class: 'ins-src' }, r.source || 'Unknown bot'), h('span', { class: 'ins-due' + (r.overdue ? ' over' : r.dueSoon ? ' soon' : '') }, dueText(r)))),
        h('div', { class: 'ins-row-nums' }, h('b', {}, `${r.daysPending}d`), h('small', {}, `${r.skips}× skip · ${r.snoozes}× later`))),
      h('div', { class: 'ins-row-bars' },
        h('div', { class: 'ins-bar' }, h('i', { style: `width:${Math.max(4, Math.round((r.score / maxScore) * 100))}%` })),
        strip(r.strip)),
      h('div', { class: 'ins-detail', hidden: true },
        h('p', { class: 'ins-state' }, r.status === 'pending' ? 'In today\u2019s deck' : r.status === 'snoozed' ? `Snoozed until ${etStamp(r.snoozedUntil)}` : 'Expired without an answer (no longer in the deck)'),
        r.body ? h('p', {}, r.body) : null, r.details ? h('p', { class: 'ins-details' }, r.details) : null));
    const act = () => {
      if (r.inDeck && jumpToCard(r.id)) return;
      const d = li.querySelector('.ins-detail'); d.hidden = !d.hidden; li.setAttribute('aria-expanded', String(!d.hidden));
    };
    li.addEventListener('click', act);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    return li;
  }
  function section(title, sub, ...kids) { return h('section', { class: 'ins-sec' }, h('div', { class: 'ins-sec-head' }, h('h4', {}, title), sub ? h('small', {}, sub) : null), ...kids); }
  // ---------- weekly recap (computed by GET /api/recap; read-only) ----------
  // Skipped & snoozed: real cards + answers only (GET /api/waiting). Empty states say why, never filler.
  async function loadWaiting() {
    const body = $('#waitingBody');
    let d; try { d = await api('/api/waiting'); } catch (e) { body.innerHTML = ''; body.append(h('p', { class: 'panel-sub' }, e.status === 401 ? 'Signed out.' : 'Could not load (offline?)')); return; }
    const frag = document.createDocumentFragment();
    const tile = (n, l, cls = '') => h('div', { class: 'ins-tile ' + cls }, h('b', {}, n), h('small', {}, l));
    const oldest = Math.max(0, ...d.passed.concat(d.waiting).map((r) => r.daysWaiting));
    frag.append(h('div', { class: 'ins-tiles' }, tile(d.totals.open, 'Open now', d.totals.open ? 'warn' : 'ok'), tile(d.totals.skipsRecorded, 'Skips recorded'),
      tile(d.totals.snoozesRecorded, 'Snoozes recorded'), tile(d.totals.open ? `${oldest}d` : '–', 'Longest wait')));
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const days = (n) => n === 0 ? 'today' : `${plural(n, 'day')} waiting`;
    const list = (items, row, empty) => items.length ? h('ul', { class: 'recap-list' }, ...items.map(row)) : h('p', { class: 'ins-empty' }, empty);
    frag.append(section('Keeps slipping', 'Open cards you skipped or snoozed, most passed first', list(d.passed, (r) => h('li', { class: 'recap-row' },
      h('b', {}, `${r.emoji} ${r.title}`.trim()), h('small', {}, [r.skips ? plural(r.skips, 'skip') : '', r.snoozes ? plural(r.snoozes, 'snooze') : '', days(r.daysWaiting), r.source, r.snoozedUntil ? 'back at 6 AM' : ''].filter(Boolean).join(' · '))),
      d.totals.open ? 'None of the open cards has been skipped or snoozed yet.' : 'Nothing open right now, so nothing is slipping.')));
    if (d.waiting.length) frag.append(section('Waiting, not yet passed', 'Open cards with no skip or snooze', list(d.waiting.slice(0, 15), (r) => h('li', { class: 'recap-row' },
      h('b', {}, `${r.emoji} ${r.title}`.trim()), h('small', {}, `${days(r.daysWaiting)} · ${r.source}`)), '')));
    frag.append(section('Bots with the most open items', 'Open cards per bot', list(d.bots, (b, i) => h('li', { class: 'recap-row' + (i === 0 ? ' recap-top' : '') },
      h('b', {}, `${b.emoji || '🤖'} ${b.source}`), h('small', {}, `${b.open} open${b.passed ? ` · ${b.passed} passed over` : ''} · oldest ${b.oldestDays}d`)), 'No bot has an open card.')));
    const first = d.history.firstAnswer ? new Date(d.history.firstAnswer).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }) : null;
    frag.append(h('p', { class: 'ins-note' }, `${d.history.note} ${first ? `Recorded since ${first}: ${plural(d.history.answers, 'answer')}.` : 'No answers recorded yet.'}${d.demo ? ' Demo: SAMPLE data.' : ''}`));
    body.innerHTML = ''; body.append(frag);
  }
  async function loadRecap() {
    const body = $('#recapBody');
    let d;
    try { d = await api('/api/recap'); } catch (e) { body.innerHTML = ''; body.append(h('p', { class: 'panel-sub' }, e.status === 401 ? 'Signed out.' : 'Could not load the recap (offline?)')); return; }
    const frag = document.createDocumentFragment();
    const since = new Date(d.weekStart).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
    const tile = (n, l, cls = '') => h('div', { class: 'ins-tile ' + cls }, h('b', {}, n), h('small', {}, l));
    frag.append(h('p', { class: 'ins-note' }, `Since ${since}${d.demo ? ' · Demo: SAMPLE data, nothing is kept' : ''}`));
    frag.append(h('div', { class: 'ins-tiles' }, tile(d.counts.decisions, 'Decisions', d.counts.decisions ? 'ok' : ''), tile(d.counts.skips, 'Skips'), tile(d.counts.snoozes, 'Snoozes'), tile(d.counts.open, 'Still open', d.counts.open ? 'warn' : 'ok')));
    const when = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short' }) + ' ' + new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
    const list = (items, row, empty) => items.length ? h('ul', { class: 'recap-list' }, ...items.map(row)) : h('p', { class: 'panel-sub' }, empty);
    frag.append(section('Decisions made', `${d.decisions.length} this week`, list(d.decisions.slice(0, 20), (a) => h('li', { class: 'recap-row' },
      h('b', {}, a.title || a.cardId), h('small', {}, `${a.label || a.gesture}${a.text ? ` · “${a.text}”` : ''} · ${a.source || ''} · ${when(a.at)}`)), 'No decisions recorded yet this week.')));
    frag.append(section('Longest skipped', 'Open cards that keep slipping', list(d.longestSkipped, (r) => h('li', { class: 'recap-row' },
      h('b', {}, `${r.emoji || ''} ${r.title}`.trim()), h('small', {}, `${r.skips} skip${r.skips === 1 ? '' : 's'} · ${r.snoozes} snooze${r.snoozes === 1 ? '' : 's'} · pending ${r.daysPending}d · ${r.source || ''}`)), 'Nothing is being skipped.')));
    frag.append(section('Waiting on you the most', 'Open cards per bot, summed days pending', list(d.waitingOn, (b, i) => h('li', { class: 'recap-row' + (i === 0 ? ' recap-top' : '') },
      h('b', {}, `${b.emoji || '🤖'} ${b.source}`), h('small', {}, `${b.open} open · ${b.waitingDays} day${b.waitingDays === 1 ? '' : 's'} waiting · oldest ${b.oldestDays}d`)), 'No bot is waiting on you.')));
    body.innerHTML = ''; body.append(frag);
  }
  async function loadInsights() {
    const body = $('#insightsBody');
    let data;
    try { data = await api('/api/insights'); } catch (e) { body.innerHTML = ''; body.append(h('p', { class: 'panel-sub' }, e.status === 401 ? 'Signed out.' : 'Could not load insights (offline?)')); return; }
    state.insights = data;
    const s = data.summary, frag = document.createDocumentFragment();
    const tile = (n, l, cls = '') => h('div', { class: 'ins-tile ' + cls }, h('b', {}, n), h('small', {}, l));
    frag.append(h('div', { class: 'ins-tiles' },
      tile(s.pending, 'Pending', s.pending ? '' : 'ok'),
      tile(s.oldestPendingDays == null ? '–' : `${s.oldestPendingDays}d`, 'Oldest pending'),
      tile(s.clearedStreak, s.clearedStreak === 1 ? 'Day cleared' : 'Days cleared', s.clearedStreak ? 'ok' : ''),
      tile(s.overdue + s.dueSoon, 'Overdue / due soon', s.overdue ? 'warn' : '')));
    if (data.demo) frag.append(h('p', { class: 'ins-note' }, 'Demo: SAMPLE cards only, no history is kept.'));

    const att = data.attention.slice(0, 12), maxScore = Math.max(1, ...att.map((r) => r.score));
    const anyTouched = data.attention.some((r) => r.skips || r.snoozes);
    frag.append(section('Needs attention', anyTouched ? 'Ranked by skips/snoozes and days pending' : 'No skips or snoozes recorded yet · ranked by days pending and due date',
      att.length ? h('ol', { class: 'ins-list' }, att.map((r) => insRow(r, maxScore))) : h('p', { class: 'ins-empty' }, 'Nothing waiting. Deck is clear.'),
      att.length ? h('p', { class: 'ins-legend' }, h('i', { class: 's-on' }), 'pending that day', h('i', { class: 's-hot' }), 'skipped/snoozed', h('i', { class: 's-na' }), 'no record') : null));

    const hasActivity = data.series.some((d) => d.covered && (d.answered || d.skipped || d.snoozed || d.new));
    const firstDay = data.history.start ? shortDay(data.history.start) : null;
    frag.append(section('Last 14 days', firstDay ? `Records start ${firstDay}${data.history.start >= '2026-10-17' ? ' (older history was lost Oct 17)' : ''}` : 'No records yet',
      hasActivity ? dayChart(data.series) : h('p', { class: 'ins-empty' }, 'No activity recorded in the last 14 days.'),
      hasActivity ? h('div', { class: 'ins-keys' }, SERIES.map(([, c, l]) => h('span', { style: `--c:${c}` }, l)), h('span', { class: 'k-na' }, 'No data')) : null,
      data.history.answerRecords ? null : h('p', { class: 'ins-note' }, 'No answers on record yet, so skip and snooze counts start at zero.')));

    const maxBot = Math.max(1, ...data.byBot.map((b) => b.open));
    frag.append(section('Open cards per bot', `${s.open} open`,
      data.byBot.length ? h('ul', { class: 'ins-bots' }, data.byBot.map((b) => h('li', {},
        h('span', { class: 'ins-bot-name' }, `${b.emoji || ''} ${b.source}`.trim()),
        h('span', { class: 'ins-bot-bar' }, h('i', { style: `width:${Math.round((b.open / maxBot) * 100)}%;--c:${b.color || '#8b7cf6'}` })),
        h('b', {}, b.open)))) : h('p', { class: 'ins-empty' }, 'No open cards.')));

    const byId = new Map(data.attention.map((r) => [r.id, r]));
    const due = data.dueSoon.map((id) => byId.get(id)).filter(Boolean);
    frag.append(section('Due soon or overdue', 'Next 48 hours, and expired without an answer',
      due.length ? h('ol', { class: 'ins-list' }, due.map((r) => insRow(r, maxScore))) : h('p', { class: 'ins-empty' }, 'Nothing due in the next 48 hours.')));
    frag.append(h('p', { class: 'ins-note' }, `Updated ${etStamp(data.generatedAt)}. Read-only: nothing here changes a card.`));
    body.innerHTML = ''; body.append(frag); body.scrollTop = 0;
  }

  // History: GET /api/answers?all=1 (includes undone answers; undo log entries are folded into "Undone").
  function etStamp(iso) {
    const d = new Date(iso);
    return `${d.toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })} ET`;
  }
  async function loadHistory() {
    const list = $('#historyList'), sub = $('#historySub');
    sub.textContent = 'Loading…';
    let data;
    try { data = await api('/api/answers?all=1'); } catch (e) { list.innerHTML = ''; sub.textContent = e.status === 401 ? 'Signed out.' : 'Could not load history (offline?)'; return; }
    const rows = (data.answers || []).filter((a) => a.gesture !== 'undo')
      .sort((a, b) => Date.parse(b.answeredAt || b.recordedAt) - Date.parse(a.answeredAt || a.recordedAt));
    list.innerHTML = '';
    sub.textContent = rows.length ? `${rows.length} answer${rows.length === 1 ? '' : 's'} · newest first` : 'No answers yet. Swipe a card and it shows up here.';
    for (const a of rows) {
      const c = COLORS[a.gesture] || '#8a84a3';
      const choice = a.gesture === 'tap3' ? (a.label || 'Reply') : (a.label || a.value || a.gesture);
      list.append(h('li', { class: 'hist-row' + (a.undone ? ' undone' : ''), 'data-answer': a.id },
        h('div', { class: 'hist-top' },
          h('span', { class: 'hist-src' }, a.source || 'Unknown bot'),
          h('time', { datetime: a.answeredAt || a.recordedAt }, etStamp(a.answeredAt || a.recordedAt))),
        h('div', { class: 'hist-title' }, a.cardTitle || a.cardId),
        h('div', { class: 'hist-meta' },
          h('span', { class: 'hist-choice', style: `--c:${c}` }, choice),
          a.undone ? h('span', { class: 'hist-undone' }, 'Undone') : null,
          a.sample ? h('span', { class: 'hist-sample' }, 'Sample') : null,
          a.attachments && a.attachments.length ? h('span', { class: 'hist-photos' }, `${a.attachments.length} photo${a.attachments.length > 1 ? 's' : ''}`) : null),
        a.text ? h('p', { class: 'hist-text' }, a.text) : null));
    }
  }

  // Notify me: subscribe this device to Web Push (server keeps subscriptions in data/push.json).
  const notifyToggle = $('#notifyToggle'), notifyHint = $('#notifyHint');
  const pushSupported = () => !STATIC_DEMO && !LOCAL_API && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  function b64uToBytes(s) { const p = '='.repeat((4 - (s.length % 4)) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (ch) => ch.charCodeAt(0)); }
  async function currentSub() { try { const reg = await navigator.serviceWorker.getRegistration(); return reg ? await reg.pushManager.getSubscription() : null; } catch (_) { return null; } }
  async function refreshNotify() {
    if (!notifyToggle) return; // friends has its own settings UI, no shared notify toggle
    if (!pushSupported() || config.demo) { notifyToggle.checked = false; notifyToggle.disabled = true; if (notifyHint) notifyHint.textContent = config.demo ? 'Not available in the demo' : 'This browser can\u2019t do notifications'; return; }
    let key = {}; try { key = await api('/api/push/key'); } catch (_) {}
    if (!key.enabled) { notifyToggle.disabled = true; notifyToggle.checked = false; if (notifyHint) notifyHint.textContent = 'Notifications aren\u2019t set up on the server yet'; return; }
    notifyToggle.disabled = false;
    const sub = await currentSub();
    notifyToggle.checked = !!sub && Notification.permission === 'granted';
    if (notifyHint) notifyHint.textContent = Notification.permission === 'denied' ? 'Blocked in Chrome\u2019s site settings' : notifyToggle.checked ? 'On for this device' : 'A morning ping when cards are waiting';
  }
  if (notifyToggle) notifyToggle.addEventListener('change', async () => {
    const want = notifyToggle.checked; notifyToggle.disabled = true;
    try {
      if (want) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') throw Object.assign(new Error('permission'), { perm });
        const { publicKey } = await api('/api/push/key');
        const reg = await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
        await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
        toast('Notifications on for this device', COLORS.right);
      } else {
        const sub = await currentSub();
        if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {}); await sub.unsubscribe(); }
        toast('Notifications off', '#fff');
      }
    } catch (e) {
      toast(e.perm === 'denied' ? 'Notifications are blocked for this site in Chrome' : 'Couldn\u2019t change notifications', COLORS.left, 2600);
    }
    notifyToggle.disabled = false; refreshNotify();
  });
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'md-refresh' && !state.busy) loadDeck(); });

  greeting();
  render();
  loadConfig();

  // ---------- First-run tutorial: a PRACTICE card that teaches the five gestures ----------
  // Local only: it never calls the API, never touches state.deck and never records an answer.
  const TOUR_KEY = 'md_tour_done';
  const TOUR_STEPS = [
    { g: 'right', icon: 'keep', title: 'Swipe right', say: 'Right means yes / the main choice.' },
    { g: 'left', icon: 'skip', title: 'Swipe left', say: 'Left means no / the other choice.' },
    { g: 'up', icon: 'later', title: 'Swipe up', say: 'Up means later: the card comes back.' },
    { g: 'down', icon: 'moved', title: 'Swipe down', say: 'Down means skip.' },
    { g: 'tap3', icon: 'details', title: 'Triple-tap', say: 'Tap three times quickly to see details or type a reply.' },
  ];
  const tour = { open: false };
  function tourDone() { try { return localStorage.getItem(TOUR_KEY) === '1'; } catch (_) { return true; } }
  function closeTour(finished) {
    if (!tour.open) return;
    tour.open = false; try { localStorage.setItem(TOUR_KEY, '1'); } catch (_) {}
    const w = tour.wrap; tour.wrap = null;
    if (w) { w.classList.add('tour-out'); setTimeout(() => w.remove(), reduced() ? 0 : 220); }
    if (finished) toast('You\u2019re ready. Practice answers were not saved.', COLORS.right, 2200);
  }
  function startTour() {
    if (tour.open || state.locked) return;
    tour.open = true; tour.step = 0;
    const card = h('div', { class: 'tour-card', role: 'group', 'aria-label': 'Practice card' },
      h('div', { class: 'tour-badge' }, 'PRACTICE \u00b7 not saved'),
      h('div', { class: 'tour-icon', 'aria-hidden': 'true' }),
      h('img', { class: 'tour-hand', src: '/assets/fx/ghost-hand.svg', alt: '', width: '120', height: '120', draggable: 'false' }),
      h('h3', { class: 'tour-title' }),
      h('p', { class: 'tour-say' }),
      h('p', { class: 'tour-note' }, 'This is a practice card. Nothing you do here is recorded or sent.'));
    const dots = h('div', { class: 'tour-dots', 'aria-hidden': 'true' }, ...TOUR_STEPS.map(() => h('i')));
    const skip = h('button', { type: 'button', class: 'tour-skip' }, 'Skip tutorial');
    const live = h('p', { class: 'tour-live', 'aria-live': 'polite' });
    const wrap = h('div', { class: 'tour-wrap', id: 'tourWrap', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How to use Morning Deck (practice)' },
      h('p', { class: 'tour-head' }, 'Quick tour \u00b7 5 gestures'), card, dots, live, skip);
    tour.wrap = wrap; tour.card = card;
    skip.addEventListener('click', () => closeTour(false));
    document.body.append(wrap);
    const show = () => {
      const s = TOUR_STEPS[tour.step];
      card.dataset.g = s.g; card.style.setProperty('--tc', COLORS[s.g]);
      card.querySelector('.tour-icon').replaceChildren(icon(s.icon, 'pk-icon tour-svg'));
      card.querySelector('.tour-title').textContent = `${tour.step + 1}/5 \u00b7 ${s.title}`;
      card.querySelector('.tour-say').textContent = s.say;
      wrap.dataset.step = s.g;
      dots.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i <= tour.step));
      card.style.transition = 'none'; card.style.transform = ''; card.style.opacity = '';
    };
    const advance = (g) => {
      const s = TOUR_STEPS[tour.step];
      if (g !== s.g) { live.textContent = `That was ${g === 'tap3' ? 'a triple-tap' : 'a swipe ' + g}. Try: ${s.title.toLowerCase()}.`; buzz(10); sfx.cue('tour_nudge'); card.style.transition = 'transform .22s cubic-bezier(.16,1,.3,1)'; card.style.transform = ''; card.classList.remove('tour-shake'); void card.offsetWidth; card.classList.add('tour-shake'); return; }
      buzz(15); sfx.cue('tour_ok'); live.textContent = `${s.title}: got it.`;
      const off = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1], tap3: [0, 0] }[g];
      card.style.transition = reduced() ? 'opacity .15s' : 'transform .26s cubic-bezier(.16,1,.3,1), opacity .26s';
      if (!reduced()) card.style.transform = g === 'tap3' ? 'scale(1.06)' : `translate3d(${off[0] * 420}px, ${off[1] * 700}px, 0) rotate(${off[0] * 14}deg)`;
      card.style.opacity = '0';
      setTimeout(() => { if (!tour.open) return; tour.step++; if (tour.step >= TOUR_STEPS.length) return closeTour(true); show(); }, reduced() ? 160 : 280);
    };
    tour.advance = advance;
    let start = null, taps = [];
    card.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY, t: performance.now() }; try { card.setPointerCapture(e.pointerId); } catch (_) {} card.style.transition = 'none'; }, { passive: true });
    card.addEventListener('pointermove', (e) => { if (!start || reduced()) return; const dx = e.clientX - start.x, dy = e.clientY - start.y; card.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${dx / 20}deg)`; }, { passive: true });
    const up = (e) => {
      if (!start) return; const dx = e.clientX - start.x, dy = e.clientY - start.y; start = null;
      const dist = Math.hypot(dx, dy), w = window.innerWidth;
      if (dist > Math.min(90, w * 0.22)) { taps = []; return advance(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')); }
      card.style.transition = 'transform .2s'; card.style.transform = '';
      if (dist < 12) { const t = performance.now(); taps = taps.filter((x) => t - x < 600); taps.push(t); if (taps.length >= 3) { taps = []; advance('tap3'); } }
    };
    card.addEventListener('pointerup', up);
    card.addEventListener('pointercancel', () => { start = null; card.style.transform = ''; });
    show();
    skip.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (e) => {
    if (!tour.open) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const k = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down', Enter: 'tap3', ' ': 'tap3' }[e.key];
    if (e.key === 'Escape') closeTour(false); else if (k) tour.advance(k);
  }, true);
  const tourRow = $('#tourRowBtn');
  if (tourRow) tourRow.addEventListener('click', () => { panels.close('settings'); startTour(); });
  window.__mdTour = { start: startTour, isOpen: () => tour.open }; // test hook (no data access)

  flushOutbox().finally(() => loadDeck({ initial: true })).finally(() => { if (!LOCAL_API && !state.locked && !tourDone() && new URLSearchParams(location.search).get('tour') !== '0') setTimeout(startTour, 500); });
  if ('serviceWorker' in navigator) {
    // App updates: the new SW skips waiting and claims this page; reload once to pick up the new shell,
    // but never mid-swipe, with the reply sheet open, or while an answer/photo is still being sent.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    const reloadWhenIdle = () => {
      if (state.busy || drag || topAnim || pendingCommits || state.sheetCard || inflight > 0 || !installWrap.hidden) return setTimeout(reloadWhenIdle, 800);
      location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return; // first install: this page is already current
      reloading = true; toast('Updating Morning Deck…', '#fff', 1600); setTimeout(reloadWhenIdle, 600);
    });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch((e) => console.warn('SW registration failed', e)));
  }
  window.MorningDeck = { state, swipe, openSheet, closeSheet, undo, flushOutbox, syncViewport, confetti, install, diag, loadDeck, loadConfig, toast, config, loadHistory, loadInsights, panels, applyTheme, render, openFold }; // used by the friends UI; handy for debugging
})();
