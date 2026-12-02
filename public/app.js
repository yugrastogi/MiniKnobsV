// MiniKnobsV — 14-knob synth panel (Filter + ADSR + two banks of four)
// Pre-mapped standard CCs, pitch/mod wheels, and two-way MIDI sync (DAW/plugin -> phone).
(() => {
  "use strict";

  const STORE = "miniknobsv.synth12.v3";
  const M = window.Controller;
  const SWEEP = 135;
  const MAX_PAGES = 16;
  const LOCAL_HOLDOFF = 300; // ms: ignore DAW echo right after you touched a control

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const midiVal = (n) => Math.round(n * 127);

  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // ------------------------------------------------------------ default layout
  // Nothing is pre-mapped or named: 14 free knobs for MIDI learn. The 12 main knobs send CC 20-31,
  // the 2 on the right plate send CC 16-17.
  function defaultControls() {
    const k = (label, cc, n, free) => {
      const c = { id: uid(), type: "knob", label, cc, n };
      if (free) c.free = true;
      return c;
    };
    const out = [];
    for (let i = 1; i <= 12; i++) out.push(k(M.CONTROL_NAMES[i - 1] || "", 19 + i, 0.5, true));
    out.push(k("", 16, 0.5, true), k("", 17, 0.5, true));
    return out;
  }

  function createPage(name, ch = 1) {
    return { id: uid(), name, ch, mod: 0, panelVersion: 2, sections: [...M.SECTION_NAMES], controls: defaultControls() };
  }

  // each page gets its own MIDI channel, so one page = one plugin
  function freeChannel() {
    const used = new Set(state.pages.map((p) => p.ch || 1));
    for (let c = 1; c <= 16; c++) if (!used.has(c)) return c;
    return 1;
  }

  function starter() {
    const p = createPage("Synth 1");
    return { v: 3, active: p.id, pages: [p] };
  }

  // migrate older 12-knob saves to 14 knobs and clean up legacy labels
  function normalizePages(s) {
    let changed = false;
    for (const p of s.pages) {
      for (const c of p.controls) {
        if (/^KNOB \d+$/.test(c.label)) { c.label = ""; changed = true; }
      }
      const knobs = p.controls.filter((c) => c.type === "knob");
      if (knobs.length < 14) {
        const usedCCs = new Set(knobs.map((c) => c.cc));
        let nextCC = 30;
        while (p.controls.filter((c) => c.type === "knob").length < 14) {
          while (usedCCs.has(nextCC) && nextCC < 119) nextCC++;
          usedCCs.add(nextCC);
          p.controls.push({ id: uid(), type: "knob", label: "", cc: nextCC, n: 0.5, free: true });
          changed = true;
        }
      }
    }
    for (const p of s.pages) if (M.upgradePanel(p)) changed = true;
    return changed;
  }

  const valid = M.validLayouts;

  function readLocal() {
    try { return JSON.parse(localStorage.getItem(STORE)); } catch (_) { return null; }
  }
  function writeLocal() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (_) {}
  }

  let state = readLocal();
  if (!valid(state)) state = starter();
  else if (normalizePages(state)) writeLocal();

  let editing = false;
  let dirty = false;
  let saveTimer = null;
  let fbTimer = null;
  const painters = new Map();
  const held = new Set();
  const targets = new Map();
  const staged = new Set();
  const pickups = new Set();
  let liveMidi = false;
  let compact = true;
  try { compact = localStorage.getItem("miniknobsv.performance") !== "false"; } catch (_) {}
  document.body.classList.toggle("performance", compact);
  const route = (c, p = currentPage()) => `${c.ch || p.ch || 1}:${c.cc}`;
  function setPerformance(on) {
    compact = on;
    document.body.classList.toggle("performance", compact);
    try { localStorage.setItem("miniknobsv.performance", String(compact)); } catch (_) {}
    pitch.repaint(); mod.repaint();
  }
  function clearRoute(c) { targets.delete(route(c)); sent.delete(c.id); staged.delete(c.id); pickups.delete(c.id); }
  function applyControl(c, raw, previous, force = false) {
    const n = M.quantize(c, raw), target = targets.get(route(c));
    c.n = n;
    if (!force && currentPage().pickup !== false && c.kind !== "toggle" && !M.crosses(previous, n, target)) {
      pickups.add(c.id); return false;
    }
    pickups.delete(c.id); staged.delete(c.id);
    const v = midiVal(n);
    if (force || sent.get(c.id) !== v) { sent.set(c.id, v); sendCtrl(c, v); }
    return true;
  }
  function loadSnapshot(snapshot) {
    const page = currentPage(), matches = M.matching(page, snapshot);
    for (const { control: c, n } of matches) { c.n = n; staged.add(c.id); sent.delete(c.id); }
    if ((page.ch || 1) === snapshot.ch) { page.mod = snapshot.mod; staged.add(`mod:${snapshot.ch}`); }
    save(); renderDeck();
    return matches.length;
  }
  function sendSnapshot(snapshot) {
    if (!liveMidi || !ws || ws.readyState !== 1) return false;
    const page = currentPage();
    loadSnapshot(snapshot);
    for (const { control: c } of M.matching(page, snapshot)) applyControl(c, c.n, c.n, true);
    if ((page.ch || 1) === snapshot.ch) {
      sendRawCC(page.ch || 1, 1, midiVal(page.mod)); staged.delete(`mod:${snapshot.ch}`);
    }
    save(); renderDeck(); return true;
  }

  function save() {
    writeLocal();
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushLayouts, 350);
  }
  function pushLayouts() {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ t: "save", layouts: state }));
      dirty = false;
    }
  }
  // values changed by the DAW are persisted too, but lazily
  function scheduleFeedbackSave() {
    clearTimeout(fbTimer);
    fbTimer = setTimeout(save, 800);
  }

  const currentPage = () => state.pages.find((p) => p.id === state.active) || state.pages[0];
  const pageCh = () => currentPage().ch || 1;
  const pitchCh = () => currentPage().pitchCh || pageCh();

  function findControl(id) {
    const page = currentPage();
    const ctrl = page.controls.find((c) => c.id === id);
    return ctrl ? { page, ctrl } : null;
  }

  // ------------------------------------------------- local-touch guard (echo)
  const localTouch = new Map();
  const touch = (key) => localTouch.set(key, performance.now());
  const isLocal = (key) => performance.now() - (localTouch.get(key) ?? -1e9) < LOCAL_HOLDOFF;

  // ---------------------------------------------------------- binary MIDI I/O
  let ws = null, retry = null;
  const sent = new Map();
  const txBuf = new Uint8Array(3);

  function setStatus(text) {
    const statusEl = $("#status");
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.dataset.state = text.startsWith("Connected") ? "live" : text.startsWith("Reconnecting") ? "offline" : "waiting";
    }
  }

  function sendRawCC(ch, cc, v) {
    if (!ws || ws.readyState !== 1) return;
    txBuf[0] = 0xB0 | ((ch - 1) & 0x0F);
    txBuf[1] = cc & 0x7F;
    txBuf[2] = v & 0x7F;
    ws.send(txBuf);
    targets.set(`${ch}:${cc}`, v / 127);
  }

  function sendCtrl(ctrl, v) {
    touch("k" + ctrl.id);
    sendRawCC(ctrl.ch || pageCh(), ctrl.cc, v);
  }

  function sendPitchBend(ch, value14) {
    if (!ws || ws.readyState !== 1) return false;
    const c = clamp(Math.round(value14), 0, 16383);
    txBuf[0] = 0xE0 | ((ch - 1) & 0x0F);
    txBuf[1] = c & 0x7F;
    txBuf[2] = (c >> 7) & 0x7F;
    ws.send(txBuf);
    return true;
  }

  const pitchSender = M.createPitchSender(sendPitchBend);

  // DAW / plugin -> phone. Fires when you change a preset or move a knob in the plugin,
  // as long as the DAW sends those CCs out to the "MiniKnobsV" MIDI port.
  function handleIncomingMidi(buf) {
    const bytes = new Uint8Array(buf);
    let changed = false;

    for (let i = 0; i + 2 < bytes.length; i += 3) {
      const status = bytes[i], d1 = bytes[i + 1], d2 = bytes[i + 2];
      const type = status & 0xF0;
      const ch = (status & 0x0F) + 1;

      if (type === 0xB0) {
        targets.set(`${ch}:${d1}`, d2 / 127);
        const cur = currentPage();
        for (const page of state.pages) {
          const pch = page.ch || 1;
          for (const c of page.controls) {
            if ((c.ch || pch) !== ch || c.cc !== d1) continue;
            if (held.has(c.id) || staged.has(c.id) || isLocal("k" + c.id)) continue;
            const n = d2 / 127;
            if (c.n === n) continue;
            c.n = n;
            changed = true;
            sent.set(c.id, d2);
            if (page === cur) { const fn = painters.get(c.id); if (fn) fn(true); }
          }
        }
        if (d1 === 1) {
          for (const page of state.pages) {
            if ((page.ch || 1) !== ch || staged.has(`mod:${ch}`)) continue;
            if (page === cur) {
              if (isLocal("mod")) continue;
              mod.setVisual(d2 / 127);
              modLast = d2;
            }
            page.mod = d2 / 127;
            changed = true;
          }
        }
      } else if (type === 0xE0 && ch === pitchCh() && !isLocal("pitch")) {
        const v14 = (d2 << 7) | d1;
        pitch.setVisual(v14 / 16383);

      }
    }
    if (changed) scheduleFeedbackSave();
  }

  function connect() {
    clearTimeout(retry);
    try {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.binaryType = "arraybuffer";
    } catch (_) {
      setStatus("Open from Mac server URL");
      return;
    }
    ws.onopen = () => setStatus("Linked");
    ws.onclose = () => {
      liveMidi = false; targets.clear(); sent.clear(); pitchSender.disconnected();
      pitch.stop(); mod.stop();
      setStatus("Reconnecting…");
      retry = setTimeout(connect, 1000);
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        handleIncomingMidi(ev.data);
        return;
      }
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (!msg || msg.t !== "hello") return;
      liveMidi = !!msg.live;
      pitchSender.recover();
      if (!msg.live) setStatus("Preview · No MIDI");
      else setStatus(msg.fb ? "Connected · Two-way MIDI" : "Connected · MIDI out");

      if (valid(msg.layouts) && !dirty) {
        const migrated = normalizePages(msg.layouts);
        if (JSON.stringify(msg.layouts) !== JSON.stringify(state)) {
          state = msg.layouts;
          writeLocal();
          renderTabs();
          renderDeck();
        }
        if (migrated) save();
      } else {
        pushLayouts(); // server has no (or an old-format) layout: it gets ours
      }
    };
  }

  // ------------------------------------------------------------ knob artwork
  // Prophet style: white ticks with every number 0-10 around a black knob. The aluminium cap is
  // a CSS element that stays still; only the white pointer line turns.
  const TICKS = (() => {
    const pt = (deg, r) => {
      const a = (deg * Math.PI) / 180;
      return [50 + r * Math.sin(a), 50 - r * Math.cos(a)];
    };
    let s = "";
    for (let i = 0; i <= 10; i++) {
      const d = -SWEEP + (i * SWEEP * 2) / 10;
      const [x1, y1] = pt(d, 33.5);
      const [x2, y2] = pt(d, 38.5);
      s += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#242522" stroke-width="1.5" stroke-linecap="round"/>`;
      const [nx, ny] = pt(d, 44.6);
      s += `<text x="${nx.toFixed(1)}" y="${(ny + 2.4).toFixed(1)}" text-anchor="middle" font-size="6.4" font-weight="700" font-style="italic" fill="#242522" font-family="Montserrat, Helvetica Neue, Arial, sans-serif">${i}</text>`;
    }
    return s;
  })();

  // Static part: printed scale, soft shadow, glossy black body
  const KNOB_BASE = `<svg viewBox="0 0 100 100">${TICKS}
    <circle cx="50" cy="54" r="29" fill="#000" opacity=".55" filter="url(#pkBlur)"/>
    <circle cx="50" cy="50" r="30" fill="url(#pkSkirt)" stroke="#000" stroke-width="1"/>
    <path d="M28.6 32 A28 28 0 0 1 40.4 23.7" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.6" stroke-linecap="round"/></svg>`;

  // Turning part: the white pointer line across the cap (thin dark edge so it reads on bright aluminium)
  const KNOB_HEAD = `<svg viewBox="0 0 100 100">
    <rect x="48.2" y="24.6" width="3.6" height="18.4" rx="1.6" fill="rgba(0,0,0,.55)"/>
    <rect x="48.8" y="25.4" width="2.4" height="16.8" rx="1.1" fill="#FBFAF4"/></svg>`;

  function buildKnob(ctrl) {
    const wrap = el("div", "ctrl");
    const number = currentPage().controls.indexOf(ctrl) + 1;
    const label = ctrl.label || `Knob ${String(number).padStart(2, "0")}`;
    const lbl = el("button", "ctrl-lbl", label);
    lbl.type = "button"; lbl.title = `Edit ${label} · CC ${ctrl.cc}`;
    lbl.addEventListener("click", () => window.PK.openCtrlSheet(ctrl.id));
    const dial = el("div", "knob-wrap" + (ctrl.kind === "toggle" ? " toggle-control" : ""));
    dial.innerHTML = `<div class="knob-base">${KNOB_BASE}</div><div class="knob-ring"></div><div class="knob-cap"></div><div class="knob-head">${KNOB_HEAD}</div><span class="switch-face"></span>`;
    dial.tabIndex = 0; dial.setAttribute("role", ctrl.kind === "toggle" ? "switch" : "slider");
    dial.setAttribute("aria-label", label);
    if (ctrl.kind !== "toggle") { dial.setAttribute("aria-valuemin", "0"); dial.setAttribute("aria-valuemax", "127"); }
    const head = $(".knob-head", dial), valEl = el("div", "ctrl-val");
    const paint = (smooth) => {
      const deg = -SWEEP + ctrl.n * SWEEP * 2;
      head.style.transition = smooth ? "transform 90ms linear" : "none";
      head.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      dial.style.setProperty("--value-angle", `${ctrl.n * 270}deg`);
      dial.classList.toggle("is-on", ctrl.n >= 0.5);
      wrap.classList.toggle("waiting-pickup", pickups.has(ctrl.id));
      wrap.classList.toggle("staged", staged.has(ctrl.id));
      const target = targets.get(route(ctrl));
      valEl.textContent = editing ? `CC ${ctrl.cc}` : pickups.has(ctrl.id) && target !== undefined
        ? `${ctrl.n < target ? "↑" : "↓"} ${midiVal(target)}` : M.display(ctrl);
      if (ctrl.kind === "toggle") dial.setAttribute("aria-checked", String(ctrl.n >= 0.5));
      else { dial.setAttribute("aria-valuenow", String(midiVal(ctrl.n))); dial.setAttribute("aria-valuetext", M.display(ctrl)); }
    };
    const reset = () => { applyControl(ctrl, ctrl.defaultN ?? 0.5, ctrl.n, true); paint(false); save(); };
    dial.addEventListener("keydown", (e) => {
      if (editing && ["Enter", " "].includes(e.key)) { e.preventDefault(); window.PK.openCtrlSheet(ctrl.id); return; }
      if (editing) return;
      if (e.key === "Backspace") { e.preventDefault(); reset(); return; }
      if (ctrl.kind === "toggle" && ["Enter", " "].includes(e.key)) {
        e.preventDefault(); applyControl(ctrl, ctrl.n >= 0.5 ? 0 : 1, ctrl.n, true); paint(false); save(); return;
      }
      const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!delta && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      const step = ctrl.kind === "stepped" ? 1 / ((ctrl.steps || 4) - 1) : ctrl.kind === "toggle" ? 1 : (e.shiftKey ? 1 : 4) / 127;
      let next = e.key === "Home" ? 0 : e.key === "End" ? 1 : ctrl.n + delta * step;
      if (delta && ctrl.kind === "bipolar" && ctrl.n === 0.5 && M.quantize(ctrl, next) === 0.5) next = 0.5 + delta * 0.026;
      applyControl(ctrl, next, ctrl.n);
      paint(false); save();
    });
    painters.set(ctrl.id, paint); paint(false);
    let drag = null, lastTap = 0, fineTimer = null;
    dial.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || drag) return;
      if (editing) { window.PK.openCtrlSheet(ctrl.id); return; }
      dial.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, y: e.clientY, raw: ctrl.n, travel: 0, fine: false };
      held.add(ctrl.id); wrap.classList.add("active");
      fineTimer = setTimeout(() => { if (drag && drag.travel < 5) { drag.fine = true; wrap.classList.add("fine"); } }, 350);
      e.preventDefault();
    });
    dial.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = drag.y - e.clientY;
      drag.travel += Math.abs(dy);
      if (drag.travel > 5) clearTimeout(fineTimer);
      const previous = ctrl.n;
      drag.raw = clamp(drag.raw + dy / ((currentPage().sensitivity || 150) * ((drag.fine || e.shiftKey) ? 5 : 1)), 0, 1);
      drag.y = e.clientY;
      if (ctrl.kind !== "toggle" && drag.travel > 3) applyControl(ctrl, drag.raw, previous);
      touch("k" + ctrl.id); paint(false);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      clearTimeout(fineTimer);
      if (e.type === "pointerup" && drag.travel < 5) {
        const now = performance.now();
        if (lastTap && now - lastTap < 300) { reset(); lastTap = 0; }
        else { lastTap = now; if (ctrl.kind === "toggle") applyControl(ctrl, ctrl.n >= 0.5 ? 0 : 1, ctrl.n, true); }
      } else lastTap = 0;
      drag = null; held.delete(ctrl.id);
      wrap.classList.remove("active", "fine"); touch("k" + ctrl.id); paint(false); save();
    };
    dial.addEventListener("pointerup", end); dial.addEventListener("pointercancel", end); dial.addEventListener("lostpointercapture", end);
    wrap.append(lbl, dial, valEl); return wrap;
  }

  // -------------------------------------------------------------- wheels
  // A wheel is a ribbed cylinder seen through a slot. The ridges and the finger-notch
  // move together as you drag. Pitch springs back to centre, mod stays where you leave it.
  function makeWheel({ slot, surface, valEl, key, initial, spring, snap, format, send, mark, onBegin = () => {}, onRelease = () => {} }) {
    const PAD = 18;
    let norm = initial;
    let ptr = null, startY = 0, startN = 0, raf = 0;

    const ctx = surface.getContext("2d");
    const RAD = Math.PI / 180;
    const VIS = 68 * RAD, SWING = 50 * RAD, STEP = 1.4 * RAD;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = slot.clientWidth, h = slot.clientHeight;
      if (!w || !h) return;
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (surface.width !== pw || surface.height !== ph) { surface.width = pw; surface.height = ph; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const R = (h / 2) / Math.sin(VIS);
      const phi = (norm - 0.5) * 2 * SWING;

      for (let y = 0; y < h; y++) {                       // body: bright in the middle, dark toward the ends
        const s = (h / 2 - (y + 0.5)) / R;
        const c = Math.sqrt(1 - s * s);
        const v = Math.round(9 + 58 * Math.pow(c, 2.4));
        ctx.fillStyle = `rgb(${v},${v},${v + 1})`;
        ctx.fillRect(0, y, w, 1.2);
      }
      for (let k = -100; k <= 100; k++) {                   // ridges
        const th = phi + k * STEP;
        if (Math.abs(th) > VIS) continue;
        const y = h / 2 - R * Math.sin(th), c = Math.cos(th);
        ctx.fillStyle = `rgba(0,0,0,${(0.8 * c).toFixed(2)})`;
        ctx.fillRect(0, y - 0.5 * c, w, 1.0 * c);
        ctx.fillStyle = `rgba(255,255,255,${(0.16 * c * c).toFixed(2)})`;
        ctx.fillRect(0, y + 0.55 * c, w, 0.6 * c);
      }
      const g = ctx.createLinearGradient(0, 0, w, 0);     // rounded rim on the left and right edges
      g.addColorStop(0, "rgba(0,0,0,.55)"); g.addColorStop(0.22, "rgba(0,0,0,0)");
      g.addColorStop(0.78, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.55)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

      if (Math.abs(phi) < VIS) {                          // finger notch, fixed to the wheel
        const y = h / 2 - R * Math.sin(phi), c = Math.cos(phi), nh = 16 * c, nx = 4;
        ctx.fillStyle = "rgba(10,9,7,.78)";
        ctx.beginPath(); ctx.roundRect(nx, y - nh / 2, w - nx * 2, nh, Math.min(4, nh / 2)); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.2)";
        ctx.fillRect(nx + 1, y + nh / 2, w - nx * 2 - 2, 1);
      }
      if (mark) {                                         // printed centre marks beside the slot (pitch wheel)
        ctx.fillStyle = "rgba(241,239,232,.9)";
        ctx.fillRect(0, h / 2 - 0.75, 5, 1.5);
        ctx.fillRect(w - 5, h / 2 - 0.75, 5, 1.5);
      }
    };

    const travel = () => Math.max(1, slot.clientHeight - PAD * 2);
    const paint = () => {
      draw();
      valEl.textContent = format(norm);
      slot.setAttribute("aria-valuemin", "0");
      slot.setAttribute("aria-valuemax", spring ? "16383" : "127");
      slot.setAttribute("aria-valuenow", String(Math.round(norm * (spring ? 16383 : 127))));
    };
    const setNorm = (n, doSend, force = false) => {
      norm = clamp(n, 0, 1);
      if (snap && Math.abs(norm - 0.5) < snap) norm = 0.5;
      paint();
      if (doSend) { touch(key); send(norm, force); }
    };
    const glide = () => {
      cancelAnimationFrame(raf);
      const from = norm, t0 = performance.now();
      const step = (t) => {
        const p = Math.min(1, (t - t0) / 150);
        const e = 1 - Math.pow(1 - p, 3);
        setNorm(from + (0.5 - from) * e, true);
        raf = p < 1 ? requestAnimationFrame(step) : 0;
        if (p === 1) onRelease();
      };
      raf = requestAnimationFrame(step);
    };

    slot.addEventListener("keydown", (e) => {
      const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!delta && !["Home", "End", " "].includes(e.key)) return;
      e.preventDefault();
      if (ptr !== null) return;
      if (!raf) onBegin();
      cancelAnimationFrame(raf); raf = 0;
      setNorm(e.key === "Home" ? 0 : e.key === "End" ? 1 : e.key === " " ? initial : norm + delta / (e.shiftKey ? 127 : 32), true);
    });
    slot.addEventListener("keyup", (e) => {
      if (ptr === null && spring && ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Home", "End"].includes(e.key)) glide();
    });
    slot.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || ptr !== null) return;
      cancelAnimationFrame(raf); raf = 0;
      onBegin();
      ptr = e.pointerId;
      slot.setPointerCapture(e.pointerId);
      startY = e.clientY; startN = norm;
      if (spring) send(norm, true);
      slot.parentElement.classList.add("active");
      touch(key);
      e.preventDefault();
    });
    slot.addEventListener("pointermove", (e) => {
      if (e.pointerId !== ptr) return;
      setNorm(startN + (startY - e.clientY) / travel(), true);
    });
    const end = (e) => {
      if (e.pointerId !== ptr) return;
      ptr = null;
      slot.parentElement.classList.remove("active");
      touch(key);
      if (spring && e.type === "pointerup") glide();
      else { if (spring) setNorm(0.5, true, true); onRelease(); }
    };
    slot.addEventListener("pointerup", end);
    slot.addEventListener("pointercancel", end);
    slot.addEventListener("lostpointercapture", end);

    if ("ResizeObserver" in window) new ResizeObserver(paint).observe(slot);
    paint();

    // Reassert bend while held for keyboards/hosts which reset it on note-on.
    if (spring) setInterval(() => { if (ptr !== null) { touch(key); send(norm, true); } }, 100);
    return {
      stop() {
        cancelAnimationFrame(raf); raf = 0;
        const previousPtr = ptr; ptr = null;
        if (previousPtr !== null && slot.hasPointerCapture(previousPtr)) slot.releasePointerCapture(previousPtr); slot.parentElement.classList.remove("active");
        if (spring) setNorm(0.5, true, true);
        onRelease();
      },
      setVisual(n) {
        if (ptr !== null || raf) return;
        norm = clamp(n, 0, 1);
        if (snap && Math.abs(norm - 0.5) < 0.001) norm = 0.5;
        paint();
      },
      repaint: paint,
    };
  }

  let pitchRoute = null;
  const pitch = makeWheel({
    slot: $("#pitch-slot"), surface: $("#pitch-surface"), valEl: $("#pitch-val"),
    key: "pitch", initial: 0.5, spring: true, snap: 0.03, mark: true,
    onBegin: () => { pitchRoute = pitchCh(); }, onRelease: () => { pitchRoute = null; },
    format: n => { const v = (n === 0.5 ? 8192 : Math.round(n * 16383)) - 8192; return v > 0 ? `+${v}` : String(v); },
    send: (n, force) => pitchSender.send(pitchRoute || pitchCh(), n, force),
  });

  let modLast = -1;
  const mod = makeWheel({
    slot: $("#mod-slot"), surface: $("#mod-surface"), valEl: $("#mod-val"),
    key: "mod", initial: 0, spring: false, snap: 0,
    format: (n) => String(midiVal(n)),
    send: (n) => {
      staged.delete(`mod:${pageCh()}`);
      currentPage().mod = n; // each page (plugin) remembers its own mod wheel
      scheduleFeedbackSave();
      const v = midiVal(n);
      if (v === modLast) return;
      modLast = v;
      sendRawCC(pageCh(), 1, v);
    },
  });

  // -------------------------------------------------------------- rendering
  function renderDeck() {
    $("#page-title").textContent = currentPage().name;
    $("#channel-label").textContent = `CHANNEL ${String(pageCh()).padStart(2, "0")}`;
    painters.clear();
    held.clear();
    const grid = $("#knob-grid");

    grid.replaceChildren();


    const knobs = currentPage().controls.filter((c) => c.type === "knob");
    const names = currentPage().sections || M.SECTION_NAMES;
    let offset = 0;
    for (let i = 0; i < 4; i++) {
      const group = el("section", `control-group group-${i + 1}`);
      group.setAttribute("aria-label", names[i] || `Section ${i + 1}`);
      group.append(el("div", "group-label", names[i] || `Section ${i + 1}`));
      const row = el("div", "group-controls");
      row.style.setProperty("--columns", M.SECTION_SIZES[i]);
      knobs.slice(offset, offset + M.SECTION_SIZES[i]).forEach(c => row.append(buildKnob(c)));
      offset += M.SECTION_SIZES[i];
      group.append(row); grid.append(group);
    }


    $("#pitch-channel").textContent = `CH ${pitchCh()}`;
    $("#pitch-slot").setAttribute("aria-label", `Pitch bend, channel ${pitchCh()}`);
    pitch.repaint();
    const pm = currentPage().mod || 0;
    mod.setVisual(pm);
    modLast = midiVal(pm);
  }

  function selectPage(id) {
    pitch.stop(); mod.stop();
    state.active = id;
    save();
    renderTabs();
    renderDeck();
  }

  function renderTabs() {
    const bar = $("#tabs");
    bar.replaceChildren();
    for (const p of state.pages) {
      const b = el("button", "tab", p.name);
      b.append(el("span", "tab-ch", `CH ${p.ch || 1}`));
      b.type = "button";
      if (p.id === state.active) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => selectPage(p.id));
      bar.append(b);
    }
    const addBtn = el("button", "tab add-page", "+ New Synth Page");
    addBtn.type = "button";
    addBtn.addEventListener("click", () => {
      if (state.pages.length >= MAX_PAGES) return;
      const p = createPage(`Synth ${state.pages.length + 1}`, freeChannel());
      state.pages.push(p);
      selectPage(p.id);
    });
    addBtn.disabled = state.pages.length >= MAX_PAGES;
    bar.append(addBtn);


  }

  $("#edit").addEventListener("click", () => {
    editing = !editing;
    if (window.PK.closeSheet) window.PK.closeSheet();
    document.body.classList.toggle("editing", editing);
    const b = $("#edit");
    b.classList.toggle("edit-on", editing);
    b.querySelector("span").textContent = editing ? "Done" : "Edit";
    b.setAttribute("aria-pressed", String(editing));

    renderTabs();
    renderDeck();
  });

  window.addEventListener("blur", () => { pitch.stop(); mod.stop(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { pitch.stop(); mod.stop(); } });

  $("#page-settings").addEventListener("click", () => window.PK.openPageSheet());
  $("#help").addEventListener("click", () => window.PK.openGuide());

  window.PK = {
    $, el, midiVal,
    get state() { return state; },
    sent, save, sendCtrl, findControl, currentPage, renderTabs, renderDeck,
    defaultControls, clearRoute, setPerformance, loadSnapshot, sendSnapshot, selectPage,
    captureSnapshot: (name) => M.capture(currentPage(), uid(), name),
    get performanceMode() { return compact; },
    get midiReady() { return liveMidi && ws && ws.readyState === 1; },
  };

  renderTabs();
  renderDeck();
  connect();
})();
