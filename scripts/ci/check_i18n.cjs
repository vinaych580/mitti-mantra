#!/usr/bin/env node
/*
 * Every translatable string in changed frontend files must exist in the
 * Hindi and Telugu catalogs (PRODUCT.md: EN/HI/TE are first-class). Kannada
 * and Tamil gaps are reported as warnings.
 *
 * Strings checked:
 *   - text of HTML elements carrying data-i18n
 *   - aria-label / title / placeholder on elements carrying data-i18n or
 *     data-voice (the switcher translates those attributes)
 *   - literal arguments ('…' or "…") of the translate helpers in JS:
 *     text(), t(), tr(), U.text(), U.t(), note(), status(), userError(),
 *     and the label of showLoading(el, '…')
 *   - rendered labels: the literal text of headings, labels, buttons,
 *     <strong>/<b>/<th>/<summary> and KPI / chart titles that JS writes as
 *     markup (`<div class="kpi__lbl">Total cost</div>`). Tool results are
 *     built that way, and i18n.js translates them in place; without this a
 *     result's labels could ship English-only and CI never notice (the
 *     dashboard did: VERDICT, BEST-FIT CROP, TEMPLATES stayed English in hi/ta).
 *     Text with an interpolation (${…}) or a string concatenation is skipped:
 *     only a whole literal can be a catalog key.
 *
 * Usage: node scripts/ci/check_i18n.cjs [base-ref] [--all] [--strict]
 *   --all checks every frontend file instead of only the changed ones.
 *   --strict makes Kannada and Tamil gaps failures too (CI runs --all --strict:
 *   scanning only changed files let 98 kn/ta gaps build up unseen).
 */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const args = process.argv.slice(2);
const all = args.includes('--all');
const base = args.find(a => !a.startsWith('--')) || process.env.BASE_REF || 'origin/master';
const FRONT = 'frontend';
const strict = args.includes('--strict');
const REQUIRED = strict ? ['hi', 'te', 'kn', 'ta'] : ['hi', 'te'];
const WARN = strict ? [] : ['kn', 'ta'];

function catalogs() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  for (const lang of ['hi', 'te', 'kn', 'ta']) {
    vm.runInContext(fs.readFileSync(path.join(FRONT, 'i18n', lang + '.js'), 'utf8'), ctx);
  }
  return ctx.window.MM_I18N_CATALOG;
}

function files() {
  if (all) {
    return fs.readdirSync(FRONT).filter(f => /\.(html|js)$/.test(f)).map(f => path.join(FRONT, f));
  }
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split('\n').filter(Boolean);
  const changed = new Set([...git('diff', '--name-only', `${base}...HEAD`), ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '--others', '--exclude-standard', FRONT)]);
  return [...changed].filter(f => /^frontend\/[^/]+\.(html|js)$/.test(f) && fs.existsSync(f) && !f.endsWith('sw.js'));
}

const norm = s => s.replace(/\s+/g, ' ').trim();
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&rsquo;/g, '’');

function stringsIn(file, source) {
  const found = new Set();
  if (file.endsWith('.html')) {
    for (const m of source.matchAll(/<([a-z0-9]+)\b([^>]*\bdata-i18n\b[^>]*)>([^<]*)</gi)) {
      const text = norm(decode(m[3]));
      if (text && /[a-z]/i.test(text)) found.add(text);
    }
  }
  for (const m of source.matchAll(/<[a-z0-9]+\b[^>]*\b(?:data-i18n|data-voice)\b[^>]*>/gi)) {
    for (const a of m[0].matchAll(/\b(?:aria-label|title|placeholder)="([^"$]+)"/g)) found.add(norm(decode(a[1])));
  }
  if (file.endsWith('.js')) {
    const add = (raw) => {
      const text = norm(decode(raw.replace(/\\(['"])/g, '$1')));
      // A concatenation ("' + text(x) + '") is code, not a key.
      if (!text || !/[a-z]{2}/i.test(text) || text.includes('${') || /['"]\s*\+|\+\s*['"]/.test(text)) return;
      found.add(text);
    };
    for (const m of source.matchAll(CALL)) add(m[2]);
    for (const m of source.matchAll(LOADING)) add(m[2]);
    for (const m of source.matchAll(MARKUP_TAG)) add(m[1]);
    for (const m of source.matchAll(MARKUP_CLASS)) add(m[1]);
  }
  return found;
}

// Translate-helper calls with a single- or double-quoted literal.
const CALL = /\b(?:U\.)?(?:text|t|tr|note|status|userError)\(\s*(['"])((?:(?!\1)[^\\]|\\.)+)\1\s*[,)]/g;
const LOADING = /\bshowLoading\([^,()]+,\s*(['"])((?:(?!\1)[^\\]|\\.)+)\1\s*\)/g;
// Rendered labels in JS-built markup: the whole text of these elements,
// when it is a literal (no tags, no ${}, no braces or quotes-concatenation).
const LABEL_TAGS = 'h2|h3|h4|h5|th|strong|button|label|b|summary|legend|figcaption';
const LABEL_CLASSES = 'kpi__lbl|chart-box__title|tool__empty__label';
const MARKUP_TAG = new RegExp(`<(?:${LABEL_TAGS})\\b[^>]*>([^<>$\`{}]+)</`, 'g');
const MARKUP_CLASS = new RegExp(`class="[^"]*\\b(?:${LABEL_CLASSES})\\b[^"]*"[^>]*>([^<>$\`{}]+)<`, 'g');

// Required by tests/check-i18n.test.cjs for stringsIn(); run as a script otherwise.
if (require.main !== module) {
  module.exports = { stringsIn };
} else {
  const C = catalogs();
  let failures = 0;
  let warnings = 0;
  let checked = 0;
  for (const file of files()) {
    const strings = stringsIn(file, fs.readFileSync(file, 'utf8'));
    checked += strings.size;
    for (const s of strings) {
      const missing = REQUIRED.filter(l => !(s in C[l]));
      const soft = WARN.filter(l => !(s in C[l]));
      if (missing.length) { failures++; console.error(`MISSING ${missing.join(',')}  ${file}: ${JSON.stringify(s)}`); }
      else if (soft.length) { warnings++; console.warn(`warn ${soft.join(',')}  ${file}: ${JSON.stringify(s)}`); }
    }
  }
  console.log(`check_i18n: ${checked} strings checked, ${failures} missing in ${REQUIRED.join('/')}, ${warnings} warnings for kn/ta.`);
  process.exit(failures ? 1 : 0);
}
