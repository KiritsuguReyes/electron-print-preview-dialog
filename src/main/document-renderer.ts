// Loads the document once in a hidden window. The same window, with the same layout,
// produces the preview PDF and the print job. That is what makes them match.
import { BrowserWindow, type Session, type WebContentsPrintOptions } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Edges, PrintSettings } from '../shared/types';
import {
  CSS_PX_PER_INCH,
  MICRONS_PER_INCH,
  MM_PER_INCH,
  countPdfPages,
  isRoll,
  mmToPx,
  parsePageRange,
  resolveMargins,
  type PartialEdges,
} from './layout';

const PAGE_STYLE_ID = '__print_preview_page__';
const ASSETS_TIMEOUT_MS = 10_000;
/** Lets runtime CSS frameworks apply their styles after the page has loaded. */
const STYLES_SETTLE_MS = 200;
const ROLL_TAIL_MM = 3;

const WAIT_FOR_ASSETS = `new Promise((resolve) => {
  const timeout = setTimeout(resolve, ${ASSETS_TIMEOUT_MS});
  const images = Array.from(document.images, (image) => image.complete || new Promise((done) => {
    image.addEventListener('load', done, { once: true });
    image.addEventListener('error', done, { once: true });
  }));
  Promise.all([...images, document.fonts.ready]).finally(() => {
    clearTimeout(timeout);
    setTimeout(resolve, ${STYLES_SETTLE_MS});
  });
}).then(() => undefined)`;

// Two animation frames, so the measure happens after the reflow.
const MEASURE = `new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    width: document.documentElement.scrollWidth,
    height: document.body ? Math.ceil(document.body.getBoundingClientRect().bottom + scrollY) : 0,
  })));
})`;

const READ_PAGE_MARGINS = `(() => {
  const margins = { top: null, right: null, bottom: null, left: null };
  const units = { mm: 1, cm: 10, in: 25.4, px: 25.4 / 96, pt: 25.4 / 72, pc: 25.4 / 6, q: 0.25, '': 25.4 / 96 };
  const toMm = (value) => {
    const match = /^([\\d.]+)([a-z]*)$/i.exec((value || '').trim());
    const factor = match && units[match[2].toLowerCase()];
    return factor ? parseFloat(match[1]) * factor : null;
  };
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSPageRule) || rule.selectorText) continue;
      margins.top = toMm(rule.style.marginTop) ?? margins.top;
      margins.right = toMm(rule.style.marginRight) ?? margins.right;
      margins.bottom = toMm(rule.style.marginBottom) ?? margins.bottom;
      margins.left = toMm(rule.style.marginLeft) ?? margins.left;
    }
  }
  return margins;
})()`;

interface Layout {
  widthMicrons: number;
  heightMicrons: number;
  margins: Edges;
}

export class DocumentRenderer {
  private documentMargins: PartialEdges = { top: null, right: null, bottom: null, left: null };

  private constructor(private readonly window: BrowserWindow) {}

  static async load(html: string, tempDir: string, session: Session): Promise<DocumentRenderer> {
    const file = path.join(tempDir, 'document.html');
    // The BOM makes Chromium read it as UTF-8 even without a <meta charset>.
    await writeFile(file, `\uFEFF${html}`, 'utf8');

    const window = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    const renderer = new DocumentRenderer(window);
    try {
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await window.loadFile(file);
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      // Paper has no scrollbars, so they must not take width while measuring.
      await window.webContents.insertCSS('::-webkit-scrollbar { width: 0; height: 0; }');
      await renderer.run(WAIT_FOR_ASSETS);
      renderer.documentMargins = await renderer.run(READ_PAGE_MARGINS);
      return renderer;
    } catch (error) {
      renderer.destroy();
      throw error;
    }
  }

  async renderPdf(settings: PrintSettings, hardware: Edges): Promise<{ pdf: Buffer; pages: number }> {
    const { widthMicrons, heightMicrons, margins } = await this.applyLayout(settings, hardware);
    const pdf = await this.window.webContents.printToPDF({
      pageSize: {
        width: widthMicrons / MICRONS_PER_INCH,
        height: heightMicrons / MICRONS_PER_INCH,
      },
      margins: {
        top: margins.top / MM_PER_INCH,
        right: margins.right / MM_PER_INCH,
        bottom: margins.bottom / MM_PER_INCH,
        left: margins.left / MM_PER_INCH,
      },
      pageRanges: parsePageRange(settings.pages).text,
      printBackground: true,
      preferCSSPageSize: false,
    });
    return { pdf, pages: countPdfPages(pdf) };
  }

  async print(settings: PrintSettings, hardware: Edges): Promise<void> {
    const { widthMicrons, heightMicrons, margins } = await this.applyLayout(settings, hardware);
    const hasMargins = Object.values(margins).some((margin) => margin > 0);
    const options: WebContentsPrintOptions = {
      silent: true,
      deviceName: settings.destination,
      color: settings.color,
      copies: settings.copies,
      pagesPerSheet: settings.pagesPerSheet,
      printBackground: true,
      pageSize: { width: widthMicrons, height: heightMicrons },
      margins: hasMargins
        ? {
            marginType: 'custom',
            top: Math.round(mmToPx(margins.top)),
            right: Math.round(mmToPx(margins.right)),
            bottom: Math.round(mmToPx(margins.bottom)),
            left: Math.round(mmToPx(margins.left)),
          }
        : { marginType: 'none' },
    };
    const { ranges } = parsePageRange(settings.pages);
    if (ranges) options.pageRanges = ranges;

    await new Promise<void>((resolve, reject) => {
      this.window.webContents.print(options, (success, reason) => {
        if (success) resolve();
        else reject(new Error(reason || 'Print failed'));
      });
    });
  }

  destroy(): void {
    if (!this.window.isDestroyed()) this.window.destroy();
  }

  private run<T>(script: string): Promise<T> {
    return this.window.webContents.executeJavaScript(script);
  }

  private async measure(widthPx: number): Promise<{ width: number; height: number }> {
    this.window.setContentSize(Math.max(widthPx, 120), 1200);
    return this.run(MEASURE);
  }

  /**
   * Scale goes through CSS zoom because the `scale` of the print APIs centers the
   * result on the page, which on a roll pushes the content far from the edge.
   */
  private setZoom(zoom: number): Promise<void> {
    return this.run(`void (document.documentElement.style.zoom = '${zoom}')`);
  }

  /**
   * Chromium lays the document out with its own @page rule and then centers it on the
   * physical paper when the sizes differ, so the rule is made to match the paper.
   */
  private setPageRule({ widthMicrons, heightMicrons, margins }: Layout): Promise<void> {
    const css =
      `@page { size: ${widthMicrons / 1000}mm ${heightMicrons / 1000}mm; ` +
      `margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; }`;
    return this.run(`(() => {
      let style = document.getElementById('${PAGE_STYLE_ID}');
      if (!style) {
        style = document.createElement('style');
        style.id = '${PAGE_STYLE_ID}';
        document.head.appendChild(style);
      }
      style.textContent = ${JSON.stringify(css)};
    })()`);
  }

  private async applyLayout(settings: PrintSettings, hardware: Edges): Promise<Layout> {
    const { paper } = settings;
    const { widthMicrons } = paper;
    const margins = resolveMargins(settings, hardware, this.documentMargins, isRoll(paper));
    const printableWidthMm = widthMicrons / 1000 - margins.left - margins.right;
    const printableWidthPx = Math.max(Math.round(mmToPx(printableWidthMm)), 60);

    let zoom = settings.scale / 100;
    if (!settings.customScale) {
      // Shrink to fit, like Chrome does when the content is wider than the paper.
      await this.setZoom(1);
      const { width } = await this.measure(printableWidthPx);
      zoom = width > printableWidthPx + 1 ? Math.max(printableWidthPx / width, 0.1) : 1;
    }
    await this.setZoom(zoom);

    let heightMicrons = paper.continuous ? 0 : paper.heightMicrons;
    if (!heightMicrons) {
      const { height } = await this.measure(printableWidthPx);
      const contentMicrons = (Math.max(height, 1) / CSS_PX_PER_INCH) * MICRONS_PER_INCH;
      const extraMm = margins.top + margins.bottom + ROLL_TAIL_MM;
      heightMicrons = Math.round(contentMicrons + extraMm * 1000);
    }

    const layout: Layout = {
      widthMicrons,
      heightMicrons: Math.max(heightMicrons, MICRONS_PER_INCH),
      margins,
    };
    await this.setPageRule(layout);
    return layout;
  }
}
