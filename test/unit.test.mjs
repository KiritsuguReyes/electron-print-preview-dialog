import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { build } from 'esbuild';

// The modules under test do not touch Electron at run time.
const dir = await mkdtemp(path.join(os.tmpdir(), 'print-preview-unit-'));
after(() => rm(dir, { recursive: true, force: true }));
await build({
  stdin: {
    contents: `
      export * from './src/main/layout';
      export * from './src/main/origins';
      export * from './src/main/messages';
      export * from './src/main/preferences';
      export * from './src/main/printers';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: path.join(dir, 'modules.cjs'),
});
const m = createRequire(import.meta.url)(path.join(dir, 'modules.cjs'));

const edges = (value) => ({ top: value, right: value, bottom: value, left: value });
const silent = { warn() {}, error() {} };

test('margins never go below what the printer can reach', () => {
  const none = { marginMode: 'none', customMarginsMm: edges(0) };
  assert.deepEqual(m.resolveMargins(none, edges(4), edges(null), false), edges(4));
  assert.deepEqual(m.resolveMargins(none, edges(0), edges(null), true), { ...edges(0), right: 1 });
});

test('default margins come from the document, 10 mm when it has none', () => {
  const byDefault = { marginMode: 'default', customMarginsMm: edges(0) };
  assert.deepEqual(m.resolveMargins(byDefault, edges(0), edges(null), false), edges(10));
  assert.deepEqual(m.resolveMargins(byDefault, edges(0), { ...edges(null), top: 0 }, false), { ...edges(10), top: 0 });
});

test('custom margins are used as they are', () => {
  const custom = { marginMode: 'custom', customMarginsMm: { top: 1, right: 0, bottom: 2, left: 3 } };
  assert.deepEqual(m.resolveMargins(custom, edges(5), edges(20), true), custom.customMarginsMm);
});

test('page ranges', () => {
  assert.deepEqual(m.parsePageRange('all'), {});
  assert.deepEqual(m.parsePageRange('1-3, 5'), { text: '1-3,5', ranges: [{ from: 0, to: 2 }, { from: 4, to: 4 }] });
  assert.deepEqual(m.parsePageRange('5-2'), {});
  assert.deepEqual(m.parsePageRange('0'), {});
  assert.deepEqual(m.parsePageRange('1;rm'), {});
});

test('counts leaf pages, not page tree nodes', () => {
  const pdf = '/Type /Pages /Count 8\n/Type /Pages /Count 3\n/Type /Page\n/Type/Page/Parent 1 0 R\n/Type /Page>>';
  assert.equal(m.countPdfPages(Buffer.from(pdf)), 3);
});

test('settings from the dialog are sanitized', () => {
  const settings = m.normalizeSettings({ destination: 'P', copies: 'x', scale: 9999, marginMode: 'evil', pagesPerSheet: 3 });
  assert.equal(settings.copies, 1);
  assert.equal(settings.scale, 200);
  assert.equal(settings.marginMode, 'default');
  assert.equal(settings.pagesPerSheet, 1);
  assert.equal(settings.paper.widthMicrons, 215_900);
});

test('origins', () => {
  const allowed = m.createOriginCheck(['https://app.example.com', 'http://localhost:4200/', 'app://main', 'file://']);
  assert.ok(allowed('https://app.example.com/orders/1?x=2'));
  assert.ok(allowed('http://localhost:4200/print'));
  assert.ok(allowed('app://main/index.html'));
  assert.ok(allowed('file:///C:/app/index.html'));
  assert.ok(!allowed('https://app.example.com.evil.com/'));
  assert.ok(!allowed('http://app.example.com/'));
  assert.ok(!allowed('http://localhost:4201/'));
  assert.ok(!allowed('app://other/'));
  assert.ok(!allowed('about:blank'));
  assert.ok(!allowed(undefined));
  assert.throws(() => m.createOriginCheck([]), /allowedOrigins/);
  assert.throws(() => m.createOriginCheck(['example.com']), /invalid origin/);
});

test('languages have the same texts and unknown ones use English', () => {
  const en = m.resolveMessages('en-US');
  const es = m.resolveMessages('es-HN');
  assert.deepEqual([en.locale, es.locale, m.resolveMessages('fr').locale], ['en', 'es', 'en']);
  assert.deepEqual(Object.keys(es.messages), Object.keys(en.messages));
  assert.equal(m.resolveMessages('en', { print: 'Go' }).messages.print, 'Go');
});

test('driver measures are converted from hundredths of an inch', () => {
  const letter = { name: 'Letter', width: 850, height: 1100 };
  assert.deepEqual(m.toPaper(letter), { name: 'Letter', widthMicrons: 215_900, heightMicrons: 279_400 });
  assert.equal(m.toPaper({ name: 'Broken', width: 0, height: 0 }), null);
  assert.deepEqual(
    m.toHardwareMargins(letter, { x: 25, y: 10, width: 800, height: 1080 }),
    { top: 2.54, right: 6.35, bottom: 2.54, left: 6.35 },
  );
  const oversized = { x: 0, y: 0, width: 900, height: 1200 };
  assert.deepEqual(m.toHardwareMargins(letter, oversized), edges(0));
});

test('preferences survive a round trip and a corrupt file', async () => {
  const file = path.join(dir, 'nested', 'preferences.json');
  const store = new m.PreferencesStore(file, silent);
  assert.deepEqual(await store.get('document', 'P'), { preferredPaper: null, preferences: null });
  await store.save('document', m.normalizeSettings({ destination: '__proto__', marginMode: 'none', scale: 80, customScale: true, paper: { name: 'A4' } }));
  const saved = await store.get('document', '__proto__');
  assert.equal(saved.preferredPaper, 'A4');
  assert.equal(saved.preferences.scale, 80);
  assert.equal((await store.get('receipt', '__proto__')).preferences, null);
  await writeFile(file, '{oops');
  assert.deepEqual(await store.get('document', 'P'), { preferredPaper: null, preferences: null });
  await store.save('document', m.normalizeSettings({ destination: 'P', paper: { name: 'A4' } }));
  assert.ok(JSON.parse(await readFile(file, 'utf8'))['document:P']);
});

const windowsPrinters = () =>
  process.platform !== 'win32'
    ? []
    : execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Add-Type -AssemblyName System.Drawing; [System.Drawing.Printing.PrinterSettings]::InstalledPrinters'], { encoding: 'utf8' })
        .split(/\r?\n/).filter(Boolean);

test('reads real paper sizes from the Windows driver', async (t) => {
  const printer = windowsPrinters().find((name) => name === 'Microsoft Print to PDF');
  if (!printer) return t.skip('needs "Microsoft Print to PDF"');
  const warnings = [];
  const catalog = new m.PrinterCatalog(m.resolveMessages('en').messages, { warn: (w) => warnings.push(w), error() {} });
  const { papers, defaultPaper } = await catalog.papers(printer);
  assert.deepEqual(warnings, []);
  assert.ok(defaultPaper.widthMicrons > 0);
  assert.ok(papers.some((paper) => /A4/.test(paper.name) && Math.abs(paper.widthMicrons - 210_000) < 500));

  const margins = await catalog.hardwareMargins(printer, papers.find((paper) => /A4/.test(paper.name)));
  assert.ok(Object.values(margins).every((margin) => margin >= 0 && margin <= 15));
  assert.deepEqual(warnings, []);

  const contents = { getPrintersAsync: async () => windowsPrinters().map((name) => ({ name, displayName: '' })) };
  const printers = await catalog.list(contents);
  assert.ok(printers.filter((entry) => entry.isDefault).length <= 1);
  assert.ok(printers.every((entry) => entry.displayName === entry.name));
});

test('a printer name cannot inject PowerShell', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const proof = path.join(dir, 'injected.txt');
  const warnings = [];
  const catalog = new m.PrinterCatalog(m.resolveMessages('en').messages, { warn: (w) => warnings.push(w), error() {} });
  const { papers } = await catalog.papers(`x\u2019; Set-Content '${proof}' 1; \u2019`);
  assert.equal(warnings.length, 1);
  assert.equal(papers.at(-1).continuous, true);
  await assert.rejects(readFile(proof));
});
