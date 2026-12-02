// Shared, dependency-free control behavior and layout validation (browser + Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Controller = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clamp = n => Math.max(0, Math.min(1, n));
  const integer = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  const str = (s, max) => typeof s === 'string' && s.length <= max;
  const norm = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  const optional = (v, check) => v === undefined || check(v);
  const channel = n => integer(n, 1, 16);
  const SECTION_SIZES = [2, 4, 4, 4];
  const SECTION_NAMES = ['Filter', 'ADSR', 'Section 3', 'Section 4'];
  const CONTROL_NAMES = ['Cutoff', 'Resonance', 'Attack', 'Decay', 'Sustain', 'Release'];
  function upgradePanel(page) {
    if (page.panelVersion === 2) return false;
    page.sections = [...SECTION_NAMES];
    page.controls.slice(0, 6).forEach((c, i) => { c.label = CONTROL_NAMES[i]; });
    page.panelVersion = 2;
    return true;
  }
  const kinds = ['continuous', 'bipolar', 'stepped', 'toggle'];
  function quantize(c, n) {
    n = clamp(n);
    if (c.kind === 'toggle') return n >= 0.5 ? 1 : 0;
    if (c.kind === 'stepped') { const steps = c.steps || 4; return Math.round(n * (steps - 1)) / (steps - 1); }
    if (c.kind === 'bipolar' && Math.abs(n - 0.5) < 0.025) return 0.5;
    return n;
  }
  function display(c) {
    if (c.kind === 'toggle') return c.n >= 0.5 ? 'ON' : 'OFF';
    if (c.kind === 'stepped') {
      const i = Math.round(c.n * ((c.steps || 4) - 1));
      return (c.labels || [])[i] || `${i + 1} / ${c.steps || 4}`;
    }
    if (c.kind === 'bipolar') {
      const v = Math.round((c.n - 0.5) * 200);
      return v > 0 ? `+${v}` : String(v);
    }
    return String(Math.round(c.n * 127)).padStart(3, '0');
  }
  function crosses(from, to, target) {
    return target === undefined || Math.abs(from - target) <= 1 / 127 || Math.abs(to - target) <= 1 / 127 || (from - target) * (to - target) <= 0;
  }
  function control(c) {
    return c && str(c.id, 64) && c.type === 'knob' && str(c.label, 14) && integer(c.cc, 0, 127) && norm(c.n) &&
      optional(c.ch, channel) && optional(c.kind, k => kinds.includes(k)) && optional(c.steps, n => integer(n, 2, 16)) &&
      optional(c.labels, a => Array.isArray(a) && a.length <= 16 && a.every(s => str(s, 14))) && optional(c.defaultN, norm);
  }
  function snapshot(s) {
    return s && str(s.id, 64) && str(s.name, 24) && channel(s.ch) && norm(s.mod) && Array.isArray(s.values) && s.values.length <= 64 &&
      s.values.every(c => c && str(c.id, 64) && integer(c.cc, 0, 127) && channel(c.ch) && norm(c.n));
  }
  function validLayouts(d) {
    return !!(d && d.v === 3 && str(d.active, 64) && Array.isArray(d.pages) && d.pages.length >= 1 && d.pages.length <= 16 &&
      d.pages.some(p => p && p.id === d.active) && new Set(d.pages.map(p => p && p.id)).size === d.pages.length &&
      d.pages.every(p => p && str(p.id, 64) && str(p.name, 40) && optional(p.ch, channel) && optional(p.mod, norm) && optional(p.pitchCh, channel) && optional(p.panelVersion, v => v === 2) &&
        optional(p.pickup, x => typeof x === 'boolean') && optional(p.sensitivity, n => [100, 150, 240].includes(n)) &&
        optional(p.sections, a => Array.isArray(a) && a.length === 4 && a.every(s => str(s, 18))) &&
        optional(p.snapshots, a => Array.isArray(a) && a.length <= 8 && a.every(snapshot)) &&
        Array.isArray(p.controls) && p.controls.length <= 64 && p.controls.every(control) &&
        new Set(p.controls.map(c => c.id)).size === p.controls.length));
  }
  function capture(page, id, name) {
    return { id, name, ch: page.ch || 1, mod: page.mod || 0,
      values: page.controls.map(c => ({ id: c.id, cc: c.cc, ch: c.ch || page.ch || 1, n: c.n })) };
  }
  function matching(page, s) {
    return s.values.flatMap(v => {
      const c = page.controls.find(c => c.id === v.id && c.cc === v.cc && (c.ch || page.ch || 1) === v.ch);
      return c ? [{ control: c, n: quantize(c, v.n) }] : [];
    });
  }
  // Cache successful outgoing writes only; incoming feedback must not suppress a bend.
  function createPitchSender(write) {
    const sent = new Map(), pending = new Set();
    return {
      send(ch, n, force = false) {
        const value = n === 0.5 ? 8192 : Math.round(clamp(n) * 16383);
        if (value === 8192) pending.add(ch);
        if (!force && sent.get(ch) === value && !pending.has(ch)) return true;
        if (!write(ch, value)) return false;
        sent.set(ch, value); if (value === 8192) pending.delete(ch);
        return true;
      },
      disconnected() { for (const [ch, value] of sent) if (value !== 8192) pending.add(ch); sent.clear(); },
      recover() { for (const ch of [...pending]) this.send(ch, 0.5, true); }
    };
  }
  return { SECTION_SIZES, SECTION_NAMES, CONTROL_NAMES, upgradePanel, createPitchSender, quantize, display, crosses, validLayouts, capture, matching };
});
