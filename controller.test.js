const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('./public/controller');
const knob = { id: 'k', type: 'knob', label: '', cc: 20, n: 0.5 };
const page = () => ({ id: 'p', name: 'Synth', ch: 2, mod: 0.3, controls: [{ ...knob }] });
const layout = p => ({ v: 3, active: 'p', pages: [p] });
test('old layouts remain valid; malformed new fields cannot reach disk', () => {
  assert.ok(M.validLayouts(layout(page())));
  for (const bad of [{kind:'code'}, {steps:1}, {steps:17}, {defaultN:NaN}, {labels:['x'.repeat(15)]}]) {
    const p = page(); Object.assign(p.controls[0], bad); assert.equal(M.validLayouts(layout(p)), false);
  }
  for (const bad of [{sections:['one']}, {sensitivity:0}, {pickup:'true'}, {snapshots:[{}]}])
    assert.equal(M.validLayouts(layout({...page(), ...bad})), false);
  const p = page(); p.controls.push({...knob}); assert.equal(M.validLayouts(layout(p)), false);
});
test('stepped selectors hit every position and MIDI endpoints', () => {
  for (let steps = 2; steps <= 16; steps++) {
    const c = {kind:'stepped', steps};
    assert.equal(M.quantize(c, -1), 0); assert.equal(M.quantize(c, 2), 1);
    for (let i = 0; i < steps; i++) assert.equal(M.quantize(c, i / (steps - 1)), i / (steps - 1));
  }
  assert.equal(M.display({kind:'stepped',steps:4,n:1/3,labels:['Sine','Saw']}), 'Saw');
});
test('bipolar centre detent, toggle endpoints, and displayed values', () => {
  assert.equal(M.quantize({kind:'bipolar'}, .52), .5);
  assert.equal(M.quantize({kind:'bipolar'}, .54), .54);
  assert.equal(M.display({kind:'bipolar',n:.5}), '0');
  assert.equal(M.display({kind:'bipolar',n:1}), '+100');
  assert.equal(M.quantize({kind:'toggle'}, .49), 0);
  assert.equal(M.quantize({kind:'toggle'}, .5), 1);
});
test('pickup waits for crossing, includes rounded MIDI values and unknown targets', () => {
  assert.equal(M.crosses(.2,.3,.8), false);
  assert.equal(M.crosses(.7,.9,.8), true);
  assert.equal(M.crosses(.9,.7,.8), true);
  assert.equal(M.crosses(.5,.4,64/127), true);
  assert.equal(M.crosses(.2,.3,undefined), true);
});
test('snapshots preserve routing and skip changed or replaced mappings', () => {
  const p = page(), s = M.capture(p,'s','Lead');
  p.snapshots = [s]; assert.ok(M.validLayouts(layout(p)));
  p.controls[0].n = .9; assert.equal(s.values[0].n,.5);
  assert.equal(M.matching(p,s).length,1);
  p.ch = 3; assert.equal(M.matching(p,s).length,0);
  p.controls[0].ch = 2; assert.equal(M.matching(p,s).length,1);
  p.controls[0].cc = 21; assert.equal(M.matching(p,s).length,0);
  p.controls[0].cc = 20; p.controls[0].id = 'new'; assert.equal(M.matching(p,s).length,0);
});
test('eight snapshots fit the save message at full sixteen-page capacity', () => {
  const pages = Array.from({length:16},(_,i) => {
    const p = {...page(),id:String(i),controls:Array.from({length:14},(_,j)=>({...knob,id:String(j)}))};
    p.snapshots = Array.from({length:8},(_,j)=>M.capture(p,String(j),'A'.repeat(24))); return p;
  });
  const d = {v:3,active:'0',pages}; assert.ok(M.validLayouts(d));
  assert.ok(Buffer.byteLength(JSON.stringify({t:'save',layouts:d})) < 256*1024);
  d.pages[0].snapshots.push(M.capture(d.pages[0],'extra','extra')); assert.equal(M.validLayouts(d),false);
});
