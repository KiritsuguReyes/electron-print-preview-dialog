import { BrowserWindow, dialog, type NativeImage, type WebContents } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  ActionResult,
  DialogInit,
  Edges,
  Messages,
  PaperHint,
  PaperOptions,
  PrintPreviewRequest,
  PrintPreviewResult,
  PrintSettings,
  Printer,
  RenderResult,
} from '../shared/types';
import { createDialogWindow, loadDialog } from './dialog-window';
import { DocumentRenderer } from './document-renderer';
import { normalizeSettings } from './layout';
import { errorMessage, type Logger } from './logger';
import type { PreferencesStore } from './preferences';
import type { PrinterCatalog } from './printers';

export interface SessionContext {
  locale: string;
  messages: Messages;
  icon?: string | NativeImage;
  logger: Logger;
  catalog: PrinterCatalog;
  preferences: PreferencesStore;
}

/** One document, from the request until its dialog closes. */
export class PreviewSession {
  private window: BrowserWindow | null = null;
  private renderer: DocumentRenderer | null = null;
  private tempDir = '';
  private result: PrintPreviewResult = { status: 'canceled' };
  private printers: Promise<Printer[]> = Promise.resolve([]);
  private closed = false;
  private renderCount = 0;
  private lastOperation: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly context: SessionContext,
    private readonly parent: BrowserWindow,
    private readonly request: PrintPreviewRequest,
  ) {}

  owns(contents: WebContents): boolean {
    return !this.closed && this.window?.webContents === contents;
  }

  async run(): Promise<PrintPreviewResult> {
    const { catalog, logger, messages, icon } = this.context;
    // Asked now because it takes a moment, and the document is loading anyway.
    this.printers = catalog.list(this.parent.webContents).catch((error: unknown) => {
      logger.error(`Could not list the printers: ${errorMessage(error)}`);
      return [];
    });
    try {
      this.tempDir = await mkdtemp(path.join(os.tmpdir(), 'electron-print-preview-'));
      this.renderer = await DocumentRenderer.load(
        this.request.html,
        this.tempDir,
        this.parent.webContents.session,
      );
      // The app window can be closed while the document loads.
      if (this.parent.isDestroyed()) return this.result;

      const window = createDialogWindow(this.parent, messages.windowTitle, icon);
      this.window = window;
      const closed = new Promise<void>((resolve) => window.once('closed', resolve));
      let closing = false;
      window.once('close', () => (closing = true));
      loadDialog(window).catch((error: unknown) => {
        // Closing the dialog while it loads also rejects, and is not an error.
        if (closing || window.isDestroyed()) return;
        this.result = { status: 'error', error: errorMessage(error) };
        window.destroy();
      });
      await closed;
      return this.result;
    } catch (error) {
      logger.error(`Could not open the print preview: ${errorMessage(error)}`);
      return { status: 'error', error: errorMessage(error) };
    } finally {
      this.closed = true;
      // Destroying the page during printToPDF() can leave Chromium's print backend
      // busy and make the following previews fail.
      await this.lastOperation;
      this.renderer?.destroy();
      await this.removeTempDir();
    }
  }

  async init(): Promise<DialogInit> {
    const { locale, messages } = this.context;
    return { printers: await this.printers, paper: this.paperHint, locale, messages };
  }

  async getPapers(destination: string): Promise<PaperOptions> {
    const [list, saved] = await Promise.all([
      this.context.catalog.papers(destination),
      this.context.preferences.get(this.paperHint, destination),
    ]);
    return { ...list, ...saved };
  }

  async render(input: PrintSettings): Promise<RenderResult> {
    try {
      const settings = normalizeSettings(input);
      const { pdf, pages } = await this.enqueue(settings, (renderer, hardware) =>
        renderer.renderPdf(settings, hardware),
      );
      const previous = this.previewPath(this.renderCount);
      this.renderCount += 1;
      const file = this.previewPath(this.renderCount);
      await writeFile(file, pdf);
      await rm(previous, { force: true }).catch(() => undefined);
      return { url: pathToFileURL(file).href, pages };
    } catch (error) {
      return { error: this.report('Could not render the preview', error) };
    }
  }

  async print(input: PrintSettings): Promise<ActionResult> {
    const settings = normalizeSettings(input);
    try {
      await this.enqueue(settings, (renderer, hardware) => renderer.print(settings, hardware));
      await this.finish({ status: 'printed', printer: settings.destination }, settings);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: this.report('Could not print', error) };
    }
  }

  async savePdf(input: PrintSettings): Promise<ActionResult> {
    const settings = normalizeSettings(input);
    try {
      if (!this.window) return { ok: false };
      const name = (this.request.title || this.context.messages.windowTitle).replace(/[\\/:*?"<>|]/g, '_');
      const { canceled, filePath } = await dialog.showSaveDialog(this.window, {
        title: this.context.messages.saveAsPdf,
        defaultPath: `${name}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };

      const { pdf } = await this.enqueue(settings, (renderer, hardware) =>
        renderer.renderPdf(settings, hardware),
      );
      await writeFile(filePath, pdf);
      await this.finish({ status: 'saved', filePath }, settings);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: this.report('Could not save the PDF', error) };
    }
  }

  close(): void {
    if (this.window && !this.window.isDestroyed()) this.window.close();
  }

  private get paperHint(): PaperHint {
    return this.request.paper === 'receipt' ? 'receipt' : 'document';
  }

  private async finish(result: PrintPreviewResult, settings: PrintSettings): Promise<void> {
    // Set first: the user may close the dialog while the preferences are written.
    this.result = result;
    await this.context.preferences.save(this.paperHint, settings);
    this.close();
  }

  /** Chromium allows a single print operation per page, so they run one after another. */
  private enqueue<T>(
    { destination, paper }: PrintSettings,
    operation: (renderer: DocumentRenderer, hardware: Edges) => Promise<T>,
  ): Promise<T> {
    const turn = this.lastOperation.then(async () => {
      const hardware = await this.context.catalog.hardwareMargins(destination, paper);
      if (this.closed || !this.renderer) throw new Error('The print preview was closed');
      return operation(this.renderer, hardware);
    });
    this.lastOperation = turn.catch(() => undefined);
    return turn;
  }

  private previewPath(index: number): string {
    return path.join(this.tempDir, `preview-${index}.pdf`);
  }

  private report(action: string, error: unknown): string {
    const message = errorMessage(error);
    if (!this.closed) this.context.logger.error(`${action}: ${message}`);
    return message;
  }

  private async removeTempDir(): Promise<void> {
    if (!this.tempDir) return;
    try {
      await rm(this.tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      this.context.logger.warn(`Could not delete the temporary files: ${errorMessage(error)}`);
    }
  }
}
