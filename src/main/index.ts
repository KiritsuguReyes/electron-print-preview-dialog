import {
  BrowserWindow,
  app,
  ipcMain,
  session as electronSession,
  type IpcMainInvokeEvent,
  type NativeImage,
  type Session,
} from 'electron';
import path from 'node:path';
import { CHANNELS } from '../shared/constants';
import type {
  Messages,
  PrintPreviewRequest,
  PrintPreviewResult,
  Printer,
  PrintSettings,
} from '../shared/types';
import type { Logger } from './logger';
import { resolveMessages } from './messages';
import { createOriginCheck } from './origins';
import { PreferencesStore } from './preferences';
import { PreviewSession, type SessionContext } from './preview-session';
import { PrinterCatalog } from './printers';

export type {
  Messages,
  PaperHint,
  Printer,
  PrintPreviewRequest,
  PrintPreviewResult,
} from '../shared/types';
export type { Logger } from './logger';

export interface SetupOptions {
  /** Origins allowed to open the dialog. Use `file://` for pages loaded with `loadFile()`. */
  allowedOrigins: string[];
  /** Language of the dialog: `en` or `es`. Defaults to the language of the app. */
  locale?: string;
  /** Replaces individual texts, or all of them to support another language. */
  messages?: Partial<Messages>;
  /** Sessions whose pages receive the API. Defaults to `session.defaultSession`. */
  sessions?: () => Session[];
  /** Icon of the dialog window. */
  icon?: string | NativeImage;
  /** Where paper, margins and scale are remembered. Defaults to a file in `userData`. */
  preferencesPath?: string;
  /** Defaults to `console`. */
  logger?: Logger;
}

export interface PrintPreview {
  /** Opens the dialog from the main process. */
  open(parent: BrowserWindow, request: PrintPreviewRequest): Promise<PrintPreviewResult>;
}

const PRELOAD = path.join(__dirname, '..', 'preload', 'app.cjs');

const consoleLogger: Logger = {
  warn: (message, ...details) => console.warn(`[print-preview] ${message}`, ...details),
  error: (message, ...details) => console.error(`[print-preview] ${message}`, ...details),
};

function registerPreload(session: Session): void {
  if (typeof session.registerPreloadScript === 'function') {
    session.registerPreloadScript({ type: 'frame', filePath: PRELOAD });
  } else {
    // Electron 34 and older.
    session.setPreloads([...session.getPreloads(), PRELOAD]);
  }
}

let installed = false;

/** Call it once in the main process, before creating the windows that will print. */
export function setupPrintPreview(options: SetupOptions): PrintPreview {
  const isAllowed = createOriginCheck(options?.allowedOrigins);
  if (installed) throw new Error('setupPrintPreview() was already called.');
  installed = true;

  let context: SessionContext | undefined;
  const getContext = (): SessionContext => {
    if (!context) {
      const logger = options.logger ?? consoleLogger;
      const { locale, messages } = resolveMessages(options.locale ?? app.getLocale(), options.messages);
      const preferencesPath =
        options.preferencesPath ?? path.join(app.getPath('userData'), 'print-preview-preferences.json');
      context = {
        locale,
        messages,
        logger,
        icon: options.icon,
        catalog: new PrinterCatalog(messages, logger),
        preferences: new PreferencesStore(preferencesPath, logger),
      };
    }
    return context;
  };

  const registerPreloads = () => {
    const sessions = options.sessions?.() ?? [electronSession.defaultSession];
    sessions.forEach(registerPreload);
  };
  // Synchronous when possible, so it is in place before the caller creates a window.
  if (app.isReady()) registerPreloads();
  else void app.whenReady().then(registerPreloads);

  // Requests made while a dialog is open wait for their turn.
  let queue: Promise<unknown> = Promise.resolve();
  let active: PreviewSession | null = null;

  const open = (parent: BrowserWindow, request: PrintPreviewRequest): Promise<PrintPreviewResult> => {
    if (typeof request?.html !== 'string' || !request.html.trim()) {
      return Promise.resolve({ status: 'error', error: '`html` must be a non-empty string' });
    }
    const turn = queue.then(async (): Promise<PrintPreviewResult> => {
      if (parent.isDestroyed()) return { status: 'canceled' };
      const current = new PreviewSession(getContext(), parent, request);
      active = current;
      try {
        return await current.run();
      } finally {
        active = null;
      }
    });
    queue = turn.catch(() => undefined);
    return turn;
  };

  const assertAllowed = (event: IpcMainInvokeEvent): void => {
    const url = event.senderFrame?.url;
    if (!isAllowed(url)) {
      throw new Error(`Print preview is not allowed for ${url ?? 'this page'}. Add its origin to allowedOrigins.`);
    }
  };

  ipcMain.handle(CHANNELS.open, (event, request: PrintPreviewRequest) => {
    assertAllowed(event);
    const parent = BrowserWindow.fromWebContents(event.sender);
    if (!parent) throw new Error('Print preview needs a page that belongs to a BrowserWindow.');
    return open(parent, request);
  });

  ipcMain.handle(CHANNELS.printers, (event): Promise<Printer[]> => {
    assertAllowed(event);
    return getContext().catalog.list(event.sender);
  });

  // The dialog channels answer only to the dialog that is open.
  const fromDialog =
    <Args extends unknown[], Result>(
      handler: (session: PreviewSession, ...args: Args) => Result,
    ) =>
    (event: IpcMainInvokeEvent, ...args: unknown[]): Result => {
      if (!active?.owns(event.sender)) throw new Error('There is no active print preview.');
      return handler(active, ...(args as Args));
    };

  ipcMain.handle(CHANNELS.init, fromDialog((session) => session.init()));
  ipcMain.handle(
    CHANNELS.papers,
    fromDialog((session, destination: string) => session.getPapers(destination)),
  );
  ipcMain.handle(
    CHANNELS.render,
    fromDialog((session, settings: PrintSettings) => session.render(settings)),
  );
  ipcMain.handle(
    CHANNELS.print,
    fromDialog((session, settings: PrintSettings) => session.print(settings)),
  );
  ipcMain.handle(
    CHANNELS.savePdf,
    fromDialog((session, settings: PrintSettings) => session.savePdf(settings)),
  );
  ipcMain.handle(CHANNELS.cancel, fromDialog((session) => session.close()));

  return { open };
}
