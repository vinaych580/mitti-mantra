// scripts/ci/check_i18n.cjs: which strings it treats as needing a catalog key.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stringsIn } = require('../scripts/ci/check_i18n.cjs');

const found = (src) => [...stringsIn('frontend/x.js', src)].sort();

test('translate-helper calls with either quote style', () => {
  assert.deepEqual(found(`text('Total cost'); tr("Try again"); userError('Pick a crop first.');`),
    ['Pick a crop first.', 'Total cost', 'Try again']);
});

test('showLoading labels', () => {
  assert.deepEqual(found(`showLoading(out, 'Checking model status…');`), ['Checking model status…']);
});

test('rendered KPI labels and headings written as markup in JS', () => {
  const src = '`<div class="kpi"><div class="kpi__lbl">Verdict</div><h4 style="x">Weekly schedule</h4><strong>Pest &amp; disease watch</strong>`';
  assert.deepEqual(found(src), ['Pest & disease watch', 'Verdict', 'Weekly schedule']);
});

test('interpolated or concatenated text is not a key', () => {
  const src = "`<div class=\"kpi__lbl\">MSP (${year})</div><strong>' + text(x) + '</strong>` text(`${a} b`)";
  assert.deepEqual(found(src), []);
});

test('numbers and symbols alone are ignored', () => {
  assert.deepEqual(found('`<b>42</b><th>₹</th>`'), []);
});
