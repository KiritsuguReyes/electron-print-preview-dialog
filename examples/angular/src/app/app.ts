import { Component, signal } from '@angular/core';
import { printPreview, type PrintPreviewRequest } from 'electron-print-preview-dialog';
import { INVOICE, RECEIPT } from './documents';

@Component({
  selector: 'app-root',
  template: `
    <h1>Print preview demo</h1>
    @if (available) {
      <p>Pick a document. Nothing is printed until you confirm.</p>
      <button type="button" (click)="printInvoice()">Print invoice</button>
      <button type="button" (click)="printReceipt()">Print receipt</button>
      <p class="status" aria-live="polite">{{ status() }}</p>
    } @else {
      <p>Open this page inside Electron to use the print preview.</p>
    }
  `,
})
export class App {
  protected readonly available = printPreview.isAvailable();
  protected readonly status = signal('');

  protected printInvoice(): Promise<void> {
    return this.print({ html: INVOICE, title: 'Invoice 1024' });
  }

  protected printReceipt(): Promise<void> {
    return this.print({ html: RECEIPT, title: 'Receipt', paper: 'receipt' });
  }

  private async print(request: PrintPreviewRequest): Promise<void> {
    const result = await printPreview.open(request);
    this.status.set(`Result: ${result.error ?? result.status}`);
  }
}
