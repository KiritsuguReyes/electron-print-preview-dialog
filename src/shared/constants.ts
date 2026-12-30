export const PDF_DESTINATION = '__pdf__';

export const BRIDGE_KEY = 'electronPrintPreview';
export const DIALOG_BRIDGE_KEY = 'printPreviewDialog';

const PREFIX = 'electron-print-preview-dialog';

export const CHANNELS = {
  open: `${PREFIX}:open`,
  printers: `${PREFIX}:printers`,
  init: `${PREFIX}:dialog:init`,
  papers: `${PREFIX}:dialog:papers`,
  render: `${PREFIX}:dialog:render`,
  print: `${PREFIX}:dialog:print`,
  savePdf: `${PREFIX}:dialog:save-pdf`,
  cancel: `${PREFIX}:dialog:cancel`,
} as const;
