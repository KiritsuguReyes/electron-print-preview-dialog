// Drives the real dialog in a real Electron. Printers are simulated: nothing is printed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
const { setupPrintPreview } = require('../dist/main/index.cjs');

app.setPath('userData', process.env.E2E_USER_DATA);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('window-all-closed', () => {});

const LASER = 'Office Laser';
const jobs = [];
let printFailure = '';
app.on('web-contents-created', (_event, contents) => {
  contents.getPrintersAsync = async () => [
    { name: LASER, displayName: 'Office Laser (2nd floor)', description: '', options: {} },
    { name: 'Receipt', displayName: 'Receipt printer', description: '', options: {} },
  ];
  contents.print = (options, callback) => {
    if (printFailure) return callback(false, printFailure);
    jobs.push(options);
    callback(true, '');
  };
});

const serve = () =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const client = request.url === '/client.mjs';
      response.setHeader('content-type', client ? 'text/javascript' : 'text/html');
      response.end(
        client
          ? fs.readFileSync(path.join(__dirname, '../dist/client/index.mjs'))
          : `<script type="module">import { printPreview } from '/client.mjs'; window.printPreview = printPreview;</script>`,
      );
    });
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });

const until = async (check, what) => {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
};

const evaluate = (window, code) => window.webContents.executeJavaScript(code);
const dialogs = () => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('/ui/index.html'));
const openDialog = () => until(() => dialogs()[0], 'the dialog');
const openReady = async () => {
  const window = await openDialog();
  await ready(window);
  return window;
};
const ready = (window) =>
  until(() => evaluate(window, `!document.getElementById('confirm').disabled`).catch(() => false), 'the preview');
const text = (window, id) => evaluate(window, `document.getElementById('${id}').textContent`);
const click = (window, id) => evaluate(window, `document.getElementById('${id}').click()`).catch(() => {});
const choose = (window, id, value, event = 'change') =>
  evaluate(window, `{ const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('${event}')); }`);
const request = (window, value) =>
  evaluate(window, `printPreview.open(${JSON.stringify(value)}).catch((e) => ({ thrown: e.message }))`);
const previewPdf = async (window) =>
  fs.readFileSync(new URL((await evaluate(window, `document.getElementById('viewer').src`)).split('#')[0])).toString('latin1');
const mediaBox = (pdf) => /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(pdf).slice(1).map(Number);
const tempDirs = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('electron-print-preview-'));
const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected about ${expected}`);

const invoice = `<!doctype html><style>
  @page { margin: 15mm } body { font-family: sans-serif; color: #222 } h1 { color: #1a56db; margin: 0 }
  table { width: 100%; border-collapse: collapse; margin-top: 24px } td, th { padding: 10px; border-bottom: 1px solid #ddd; text-align: left }
  th { background: #eef2ff } .total { text-align: right; font-size: 20px; margin-top: 24px }
</style><h1>Invoice #1024</h1><p>Acme Inc. · 42 Example Street</p>
<table><tr><th>Item</th><th>Qty</th><th>Price</th></tr>
<tr><td>Espresso beans, 1 kg</td><td>2</td><td>$36.00</td></tr><tr><td>Ceramic cup</td><td>4</td><td>$28.00</td></tr>
<tr><td>Paper filters</td><td>1</td><td>$6.50</td></tr></table><p class="total"><b>Total $70.50</b></p>`;
const longDocument = `<!doctype html>${'<div style="break-after: page">Page</div>'.repeat(19)}<div>End</div>`;
const receipt = `<!doctype html><style>@page { margin: 0 } body { margin: 0; font: 14px monospace }</style>${'<div>1 x Coffee ........ $3.00</div>'.repeat(30)}`;

const tests = {
  async 'the page gets the API without a preload of its own'({ page }) {
    assert.equal(await evaluate(page, 'printPreview.isAvailable()'), true);
    const printers = await evaluate(page, 'printPreview.getPrinters()');
    assert.deepEqual(printers.map((p) => p.name), [LASER, 'Receipt']);
  },

  async 'other origins are rejected'({ blocked }) {
    const result = await request(blocked, { html: invoice });
    assert.match(result.thrown, /not allowed/);
    assert.equal(dialogs().length, 0);
  },

  async 'invalid HTML is reported'({ page }) {
    assert.equal((await request(page, { html: '' })).status, 'error');
  },

  async 'saves a PDF identical in size to the preview'({ page }) {
    const target = path.join(process.env.E2E_USER_DATA, 'invoice.pdf');
    let suggested;
    dialog.showSaveDialog = async (_window, options) => {
      suggested = options.defaultPath;
      return { canceled: false, filePath: target };
    };
    const result = request(page, { html: invoice, title: 'Invoice 10/24' });
    const window = await openReady();
    assert.equal(await text(window, 'sheetCount'), '1 sheet of paper');
    await evaluate(window, `document.querySelector('details').open = true`);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    fs.writeFileSync(`${process.env.E2E_OUTPUT}.png`, (await window.webContents.capturePage()).toPNG());

    await choose(window, 'destination', '__pdf__');
    await until(async () => (await text(window, 'sheetCount')) === '1 page', 'the PDF destination');
    const box = mediaBox(await previewPdf(window));
    await click(window, 'confirm');
    assert.deepEqual(await result, { status: 'saved', filePath: target });
    assert.equal(suggested, 'Invoice 10_24.pdf');
    assert.deepEqual(mediaBox(fs.readFileSync(target, 'latin1')), box);
    near(box[0], 612, 1, 'letter width');
  },

  async 'counts long documents and honors page ranges'({ page }) {
    const result = request(page, { html: longDocument });
    const window = await openReady();
    assert.equal(await text(window, 'sheetCount'), '20 sheets of paper');
    await choose(window, 'pages', 'custom');
    await choose(window, 'pageRange', '2-4, 7', 'input');
    await ready(window);
    assert.equal(await text(window, 'sheetCount'), '4 sheets of paper');
    await click(window, 'confirm');
    assert.deepEqual(await result, { status: 'printed', printer: LASER });
    assert.deepEqual(jobs.at(-1).pageRanges, [{ from: 1, to: 3 }, { from: 6, to: 6 }]);
  },

  async 'a receipt prints on the same page the preview shows'({ page }) {
    const result = request(page, { html: receipt, paper: 'receipt' });
    const window = await openReady();
    await choose(window, 'destination', 'Receipt');
    await ready(window);
    const pdf = await previewPdf(window);
    const [width, height] = mediaBox(pdf);
    assert.equal(await text(window, 'sheetCount'), '1 sheet of paper');
    near(width, (80 / 25.4) * 72, 1, 'roll width');
    assert.ok(height > 300, `roll height follows the content: ${height}`);
    await choose(window, 'copies', '2', 'input');
    await click(window, 'confirm');
    assert.equal((await result).status, 'printed');
    const job = jobs.at(-1);
    assert.equal(job.deviceName, 'Receipt');
    assert.equal(job.copies, 2);
    near((job.pageSize.width / 25400) * 72, width, 1, 'printed width');
    near((job.pageSize.height / 25400) * 72, height, 1, 'printed height');
    assert.deepEqual(job.margins, { marginType: 'custom', top: 0, right: 4, bottom: 0, left: 0 });
  },

  async 'content wider than the roll is shrunk instead of cut'({ page }) {
    const html = `<!doctype html><style>@page { margin: 0 } body { margin: 0 }</style><div style="width: 1200px; height: 600px; background: #eee"></div>`;
    const result = request(page, { html, paper: 'receipt' });
    const window = await openReady();
    await choose(window, 'destination', 'Receipt');
    await ready(window);
    const [, height] = mediaBox(await previewPdf(window));
    // 79 mm wide keeps the 2:1 ratio (39.5 mm) plus the 3 mm tail.
    near(height, ((39.5 + 3) / 25.4) * 72, 4, 'shrunk height');
    await click(window, 'cancel');
    assert.deepEqual(await result, { status: 'canceled' });
  },

  async 'remembers paper and margins after printing, not after canceling'({ page }) {
    const session = async (act) => {
      const result = request(page, { html: invoice });
      const window = await openReady();
      await act(window);
      return result;
    };
    const set = async (window, mode) => {
      await choose(window, 'paper', '1');
      await choose(window, 'margins', mode);
      await ready(window);
    };
    await session(async (window) => { await set(window, 'none'); await click(window, 'confirm'); });
    await session(async (window) => { await set(window, 'minimum'); await click(window, 'cancel'); });
    await session(async (window) => {
      assert.equal(await evaluate(window, `document.getElementById('paper').value`), '1');
      assert.equal(await evaluate(window, `document.getElementById('margins').value`), 'none');
      await click(window, 'cancel');
    });
  },

  async 'a failed print keeps the dialog open with the reason'({ page }) {
    const result = request(page, { html: invoice });
    const window = await openReady();
    printFailure = 'Printer is offline';
    await click(window, 'confirm');
    await until(async () => /offline/.test(await text(window, 'actionError')), 'the error');
    printFailure = '';
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    assert.deepEqual(await result, { status: 'canceled' });
  },

  async 'simultaneous requests are shown one after another'({ page }) {
    const results = [1, 2, 3].map(() => request(page, { html: longDocument }).catch((error) => error));
    for (const result of results) {
      const window = await openDialog();
      assert.equal(dialogs().length, 1);
      window.close(); // While it is still rendering.
      assert.deepEqual(await result, { status: 'canceled' });
    }
    const last = request(page, { html: invoice });
    const window = await openReady();
    await click(window, 'cancel');
    await last;
  },

  async 'closing the app window ends the request and leaves nothing behind'({ page, before }) {
    request(page, { html: invoice }).catch(() => {});
    await openReady();
    page.destroy();
    await until(() => BrowserWindow.getAllWindows().length === 1, 'every window to close');
    await until(() => tempDirs().every((name) => before.includes(name)), 'the temporary files to go');
  },
};

(async () => {
  let failed = 0;
  const [allowedOrigin, otherOrigin] = [await serve(), await serve()];
  // Before `ready`, like most apps do.
  setupPrintPreview({
    allowedOrigins: [allowedOrigin],
    locale: 'en-US',
    logger: { warn() {}, error: (message) => console.log(`    log: ${message}`) },
  });
  await app.whenReady();
  console.log(`Electron ${process.versions.electron}, Chromium ${process.versions.chrome}`);

  const before = tempDirs();
  const createPage = async (url) => {
    const window = new BrowserWindow({ x: -5000, y: 0, width: 1280, height: 800 });
    await window.loadURL(url);
    return window;
  };
  const context = { before, page: await createPage(allowedOrigin), blocked: await createPage(otherOrigin) };

  for (const [name, run] of Object.entries(tests)) {
    const start = Date.now();
    try {
      await run(context);
      console.log(`  ok   ${name} (${Date.now() - start} ms)`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n${error.stack}`);
      for (const window of dialogs()) window.destroy();
      printFailure = '';
    }
  }
  console.log(failed ? `${failed} failed` : `${Object.keys(tests).length} passed`);
  app.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
