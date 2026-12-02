// Touch-first setup sheets. Performance controls stay on the deck.
(() => {
  'use strict';
  const PK = window.PK, M = window.Controller;
  const { $, el, save, renderTabs, renderDeck } = PK;
  const sheet = $('#sheet'), scrim = $('#scrim');
  let previousFocus = null, stopSweep = null;
  const background = [...document.body.children].filter(n => ![sheet, scrim].includes(n) && !['SCRIPT', 'SVG'].includes(n.tagName));
  function show(nodes) {
    if (sheet.hidden) previousFocus = document.activeElement;
    if (stopSweep) stopSweep();
    sheet.replaceChildren(...nodes); sheet.hidden = false; scrim.hidden = false;
    background.forEach(n => { n.inert = true; });
    const title = sheet.querySelector('h2');
    title.tabIndex = -1; title.focus(); // Opening settings must not summon the phone keyboard.
    sheet.scrollTop = 0;
  }
  function close() {
    if (stopSweep) stopSweep();
    sheet.hidden = true; scrim.hidden = true; sheet.replaceChildren();
    background.forEach(n => { n.inert = false; });
    const focus = previousFocus && previousFocus.isConnected ? previousFocus : $('#page-settings');
    focus.focus();
  }
  scrim.addEventListener('click', close);
  document.addEventListener('keydown', e => { if (!sheet.hidden && e.key === 'Escape') close(); });
  sheet.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const items = [...sheet.querySelectorAll('input, select, button')].filter(n => !n.disabled);
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement.tagName === 'H2')) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  function heading(text) { const h = el('h2', null, text); h.id = 'sheet-title'; return h; }
  function button(text, action, cls = '') {
    const b = el('button', `btn ${cls}`, text); b.type = 'button'; b.addEventListener('click', action); return b;
  }
  const hint = text => el('p', 'hint', text);
  const row = (...nodes) => { const r = el('div', 'row'); r.append(...nodes); return r; };
  function field(label, type, value, change, max = 24) {
    const wrap = el('label', 'field'), input = el('input');
    input.type = type; input.value = value;
    if (type === 'number') input.inputMode = 'numeric'; else input.maxLength = max;
    input.addEventListener('change', () => { if (stopSweep) stopSweep(); change(input); });
    wrap.append(el('span', null, label), input); return { wrap, input };
  }
  function numeric(label, value, lo, hi, change) {
    const f = field(label, 'number', value, input => {
      const n = Number(input.value);
      if (input.value.trim() && Number.isInteger(n) && n >= lo && n <= hi) { value = n; change(n); }
      input.value = value;
    });
    f.input.min = lo; f.input.max = hi; f.input.step = 1; return f.wrap;
  }
  function select(label, value, options, change) {
    const wrap = el('label', 'field'), input = el('select');
    for (const [v, text] of options) { const o = el('option', null, text); o.value = v; input.append(o); }
    input.value = value; input.addEventListener('change', () => { if (stopSweep) stopSweep(); change(input.value); });
    wrap.append(el('span', null, label), input); return wrap;
  }
  function confirmButton(text, action) {
    let armed = false;
    return button(text, e => { if (!armed) { armed = true; e.currentTarget.textContent = 'Tap again to confirm'; } else action(); }, 'danger');
  }
  function finish(back) { return row(button('Back', back), button('Done', close, 'primary')); }
  const refresh = () => { save(); renderTabs(); renderDeck(); };

  function openGuide() {
    const list = el('ol', 'guide-steps');
    for (const text of [
      'Start MiniKnobsV on your computer. Keep your phone on the same Wi-Fi and enable the MiniKnobsV MIDI input in your DAW (loopMIDI on Windows).',
      'Set your track to this page’s channel. Use MIDI Learn in your plugin, then move a control. Tap its name to edit the mapping or send a learn sweep.',
      'Hold a knob still briefly, then drag for fine adjustment. Double-tap it to restore its saved default. A switch toggles on a single tap.',
      'Use Page menu to name sections, save snapshots, or change sensitivity. A snapshot loads onto the phone silently; Send to instrument deliberately sends its values.',
      'Pickup arrows mean a known instrument value differs from the phone: move toward the indicated MIDI value before the knob sends. This needs feedback; without it, the phone cannot know the plugin’s current position.'
    ]) list.append(el('li', null, text));
    show([heading('Your instrument, at your fingertips'), list,
      hint('Keyboard: arrows adjust, Shift makes small steps, Home/End reach the limits, Backspace restores a knob default. Preview means no MIDI output; reconnecting means the computer connection was lost.'),
      button('Got it', close, 'primary')]);
  }
  function openCtrlSheet(id) {
    const found = PK.findControl(id); if (!found) return;
    const { ctrl, page } = found;
    const name = field('Control name', 'text', ctrl.label, input => { ctrl.label = input.value.slice(0, 14); refresh(); }, 14);
    name.input.placeholder = 'e.g. Filter cutoff';
    const mapping = row(
      numeric('MIDI CC', ctrl.cc, 0, 127, n => { PK.clearRoute(ctrl); ctrl.cc = n; refresh(); }),
      select('Channel', String(ctrl.ch || 0), [['0', `Follow page · CH ${page.ch || 1}`], ...Array.from({length:16}, (_, i) => [String(i + 1), `Channel ${i + 1}`])], value => {
        PK.clearRoute(ctrl); if (+value) ctrl.ch = +value; else delete ctrl.ch; refresh();
      })
    );
    const kind = select('Control behavior', ctrl.kind || 'continuous', [
      ['continuous', 'Continuous knob'], ['bipolar', 'Bipolar · centre detent'], ['stepped', 'Stepped selector'], ['toggle', 'On / off switch']
    ], value => { ctrl.kind = value; ctrl.n = M.quantize(ctrl, ctrl.n); PK.clearRoute(ctrl); refresh(); openCtrlSheet(id); });
    const extra = [];
    if (ctrl.kind === 'stepped') {
      extra.push(numeric('Number of positions', ctrl.steps || 4, 2, 16, n => { ctrl.steps = n; ctrl.n = M.quantize(ctrl, ctrl.n); refresh(); }));
      const labels = field('Position names · separated by commas', 'text', (ctrl.labels || []).join(', '), input => {
        ctrl.labels = input.value.split(',').slice(0, 16).map(x => x.trim().slice(0, 14)); refresh();
      }, 238);
      labels.input.placeholder = 'Sine, Triangle, Saw, Square'; extra.push(labels.wrap);
      extra.push(hint('Positions send evenly spaced MIDI values from 0 to 127. Match the number of positions to your plugin.'));
    }
    if (ctrl.kind === 'bipolar') extra.push(hint('The display runs from −100 to +100 with a centre detent. MIDI still sends 0–127; centre sends 64.'));
    const defaults = button(`Set current value (${M.display(ctrl)}) as default`, e => {
      ctrl.defaultN = ctrl.n; save(); e.currentTarget.textContent = 'Default saved · double-tap to restore';
    });
    const sweep = button('Send MIDI Learn Sweep', () => {
      if (!PK.midiReady) { sweep.textContent = 'Connect a MIDI output first'; return; }
      if (stopSweep) return;
      const home = Math.round(ctrl.n * 127), t0 = performance.now();
      let timer = null, last = -1;
      sweep.disabled = true; sweep.textContent = 'Sweeping…';
      stopSweep = () => {
        clearTimeout(timer); PK.sendCtrl(ctrl, home); PK.sent.set(id, home);
        sweep.disabled = false; sweep.textContent = 'Send MIDI Learn Sweep'; stopSweep = null;
      };
      const step = () => {
        const p = (performance.now() - t0) / 900;
        if (p >= 1) { stopSweep(); return; }
        const v = Math.round((p < 0.5 ? p * 2 : (1 - p) * 2) * 127);
        if (v !== last) { last = v; PK.sendCtrl(ctrl, v); }
        timer = setTimeout(step, 16);
      };
      step();
    }, 'primary');
    show([heading(ctrl.label || 'Edit control'), name.wrap, mapping, kind, ...extra, defaults,
      hint('Changing setup is silent. Double-tapping a control sends its default immediately.'), sweep,
      hint('Use MIDI Learn to assign these labels to the actual plugin parameters. Closing this sheet stops the sweep.'), button('Done', close)]);
  }
  function openSnapshots() {
    const page = PK.currentPage();
    const list = el('div', 'snapshot-list'), message = hint('Load changes the phone only. Send applies the stored values to matching mappings on this page.');
    message.setAttribute('role', 'status');
    const snapshots = page.snapshots || [];
    if (!snapshots.length) list.append(hint('No snapshots yet. Set your controls, give this sound a name, and save it below.'));
    for (const snapshot of snapshots) {
      const item = el('div', 'snapshot-item');
      const matches = M.matching(page, snapshot).length;
      item.append(el('strong', null, snapshot.name), hint(`${matches} / ${snapshot.values.length} matching controls · CH ${snapshot.ch}`));
      item.append(row(
        button('Load', () => { const count = PK.loadSnapshot(snapshot); message.textContent = `Loaded ${count} controls on the phone only. Dots mark unsent values.`; }),
        button('Send to instrument', () => {
          message.textContent = PK.sendSnapshot(snapshot) ? `Sent ${matches} matching controls${(page.ch || 1) === snapshot.ch ? ' and modulation' : ''}.` : 'No MIDI output connected. Reconnect before sending.';
        }, 'primary')
      ));
      item.append(confirmButton('Delete snapshot', () => { page.snapshots = snapshots.filter(s => s !== snapshot); save(); openSnapshots(); }));
      list.append(item);
    }
    const name = field('Snapshot name', 'text', '', () => {}, 24); name.input.placeholder = 'e.g. Warm lead';
    const capture = button('Save current values', () => {
      const title = name.input.value.trim();
      if (!title) { message.textContent = 'Give your snapshot a name first.'; name.input.focus(); return; }
      if ((page.snapshots || []).length >= 8) return;
      page.snapshots = [...(page.snapshots || []), PK.captureSnapshot(title.slice(0, 24))]; save(); openSnapshots();
    }, 'primary');
    capture.disabled = snapshots.length >= 8;
    show([heading('Snapshots'), message, list, name.wrap, capture,
      hint('Up to 8 snapshots per page. These store controller values, not plugin presets. Changed mappings are skipped; pitch bend is never recalled.'), finish(openPageSheet)]);
  }
  function openSections() {
    const page = PK.currentPage();
    const names = page.sections || [...M.SECTION_NAMES];
    const ranges = ['1–2 · Cutoff / Resonance', '3–6 · ADSR', '7–10', '11–14'];
    const fields = names.map((name, i) => field(`Controls ${ranges[i]}`, 'text', name, input => {
      page.sections = [...names]; names[i] = input.value.trim().slice(0, 18); page.sections[i] = names[i]; refresh();
    }, 18).wrap);
    show([heading('Panel sections'), hint('Four sections: Filter (2), ADSR (4), and two banks of four. All 14 controls share the main panel.'), ...fields, finish(openPageSheet)]);
  }
  function openPageSheet() {
    const page = PK.currentPage();
    const name = field('Page name', 'text', page.name, input => { page.name = input.value.trim().slice(0, 20) || 'Synth'; refresh(); }, 20);
    const ch = numeric('Page MIDI channel', page.ch || 1, 1, 16, n => {
      PK.selectPage(page.id); // Release pitch on its old channel before routing changes.
      page.controls.forEach(PK.clearRoute); page.ch = n; refresh();
    });
    const pitchChannel = select('Pitch wheel channel', String(page.pitchCh || 0), [['0', 'Follow page channel'], ...Array.from({length:16}, (_,i) => [String(i + 1), `Channel ${i + 1}`])], v => { PK.selectPage(page.id); if (+v) page.pitchCh = +v; else delete page.pitchCh; refresh(); });
    const view = select('View on this phone', String(PK.performanceMode), [['true', 'Performance · more room for controls'], ['false', 'Studio · full panel headings']], v => PK.setPerformance(v === 'true'));
    const sensitivity = select('Knob travel', String(page.sensitivity || 150), [['100','Fast · short movement'],['150','Balanced'],['240','Precise · longer movement']], v => { page.sensitivity = +v; save(); });
    const pickup = select('Soft takeover for knobs', String(page.pickup !== false), [['true','On · catch the known instrument value'],['false','Off · send immediately']], v => { page.pickup = v === 'true'; refresh(); });
    const reset = confirmButton('Reset knob mapping', () => { page.controls.forEach(PK.clearRoute); page.controls = PK.defaultControls(); refresh(); close(); });
    const del = confirmButton('Delete page', () => {
      if (PK.state.pages.length < 2) return;
      const next = PK.state.pages.find(p => p !== page);
      PK.selectPage(next.id); PK.state.pages = PK.state.pages.filter(p => p !== page); refresh(); close();
    });
    del.disabled = PK.state.pages.length < 2;
    show([heading('Page menu'), row(name.wrap, ch), pitchChannel, hint('Pitch must reach the same instrument and channel as your keyboard notes. Set a nonzero pitch-bend range in the plugin. DAW track routing still applies.'), view, row(button('Panel sections', openSections), button('Snapshots', openSnapshots)),
      sensitivity, pickup, hint('Pickup uses the latest MIDI feedback. Without a known value, movement sends normally. Switches, resets, and Send to instrument deliberately apply values immediately. Knobs can override the page channel in their own settings.'),
      row(reset, del), button('Done', close, 'primary')]);
  }
  Object.assign(PK, { openGuide, openCtrlSheet, openPageSheet, closeSheet: close });
})();
