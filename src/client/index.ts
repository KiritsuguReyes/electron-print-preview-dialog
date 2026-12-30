import type {
  PrintPreviewBridge,
  PrintPreviewRequest,
  PrintPreviewResult,
  Printer,
} from '../shared/types';

export type { PaperHint, Printer, PrintPreviewRequest, PrintPreviewResult } from '../shared/types';

function getBridge(): PrintPreviewBridge | undefined {
  return (globalThis as { electronPrintPreview?: PrintPreviewBridge }).electronPrintPreview;
}

function requireBridge(): PrintPreviewBridge {
  const bridge = getBridge();
  if (!bridge) {
    throw new Error(
      'electron-print-preview-dialog is not available. Check isAvailable() before calling it, ' +
        'and make sure setupPrintPreview() runs in the Electron main process before the window is created.',
    );
  }
  return bridge;
}

export const printPreview = {
  /** `false` in a regular browser, or when the main process did not call `setupPrintPreview()`. */
  isAvailable(): boolean {
    return getBridge() !== undefined;
  },

  /** Opens the dialog. Resolves once the user prints, saves or cancels. */
  async open(request: PrintPreviewRequest): Promise<PrintPreviewResult> {
    return requireBridge().open(request);
  },

  async getPrinters(): Promise<Printer[]> {
    return requireBridge().getPrinters();
  },
};
