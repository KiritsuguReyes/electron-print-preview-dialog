# electron-print-preview-dialog

A Chrome-style print preview for Electron apps on Windows. `window.print()` in Electron opens the system dialog without a preview; this package adds one, for regular paper and for thermal receipt rolls.

> **Windows only.** macOS and Linux are not supported.

![Previewing an invoice, changing its margins and scale, and printing a receipt](docs/demo.gif)

**[Download the demo for Windows](https://github.com/KiritsuguReyes/electron-print-preview-dialog/releases/download/v0.1.0/print-preview-demo.exe)** to try it with your own printers. It needs no installation. The file is not signed, so Windows may show an "unknown publisher" warning.

- **The preview is the print job.** Both come from the same hidden page with the same paper, margins and scale, so lines and pages break in the same place.
- **Receipt rolls.** 58 mm and 80 mm rolls get a page as long as the content.
- **Real paper sizes.** They are read from the Windows printer driver, with its unprintable margins.
- **Familiar controls.** Destination, page range, copies, color, paper, pages per sheet, margins, scale, and save as PDF. Choices are remembered per printer.
- **Any framework.** Angular, React, Vue or plain JavaScript. TypeScript types included, no dependencies.
- **English and Spanish**, and you can supply your own texts.

## Install

```sh
npm install electron-print-preview-dialog
```

The package has two halves: one runs in Electron and the other in your web app. If they are separate projects, install it in both.

## Use

**1. In the Electron main process**, once, before creating your windows:

```js
const { setupPrintPreview } = require('electron-print-preview-dialog/main');

setupPrintPreview({
  allowedOrigins: ['https://app.example.com', 'http://localhost:4200'],
});
```

You do not need to change your preload script.

**2. In your web app:**

```ts
import { printPreview } from 'electron-print-preview-dialog';

if (printPreview.isAvailable()) {
  const result = await printPreview.open({
    html: '<!doctype html><h1>Invoice #1024</h1>',
    title: 'Invoice 1024',
  });
  console.log(result.status); // 'printed', 'saved', 'canceled' or 'error'
} else {
  window.print(); // Regular browser
}
```

The demo is a complete Angular app. Its source is in [`examples/angular`](examples/angular), and `npm install && npm start` runs it.

## API

### `printPreview` (web app)

| Method | Description |
|---|---|
| `isAvailable()` | `false` in a regular browser, or if `setupPrintPreview()` was not called. |
| `open(request)` | Opens the dialog and resolves when it closes. Requests made while it is open wait for their turn. |
| `getPrinters()` | Resolves to `{ name, displayName, isDefault }[]`. |

`request`:

| Field | Description |
|---|---|
| `html` | A complete HTML document. |
| `title` | Suggested name for the PDF file. |
| `paper` | `'receipt'` preselects a thermal roll. `'document'`, the default, preselects the printer's own paper. |

The result has a `status`, plus `printer` when printed, `filePath` when saved, or `error`. `printed` means the driver accepted the job, not that the paper came out.

### `setupPrintPreview(options)` (main process)

| Option | Description |
|---|---|
| `allowedOrigins` | **Required.** Origins that can open the dialog. Use `file://` for pages loaded with `loadFile()`. |
| `locale` | `'en'` or `'es'`. Defaults to the language of the app. |
| `messages` | Replaces any text of the dialog. |
| `icon` | Icon of the dialog window. |
| `sessions` | Function returning the sessions that get the API. Defaults to the default session. |
| `preferencesPath` | Where choices are remembered. Defaults to a file in `userData`. |
| `logger` | Object with `warn` and `error`. Defaults to `console`. |

It returns `{ open(parentWindow, request) }`, to open the dialog from the main process.

## Writing the HTML

- Use absolute URLs or `data:` URIs for images, fonts and styles. The document is loaded from a temporary file, so relative URLs do not resolve.
- Set the default margins with `@page { margin: 10mm }`.
- Scripts in the document run. Only pass HTML you trust, and escape any user input in it.
- The preview waits up to 10 seconds for images and fonts.

## Good to know

- Requires Windows and Electron 34 or newer. The tests run on Electron 34 and 45.
- If the driver does not report its paper sizes, the dialog offers a built-in list: Letter, A4, Legal, and 80 mm and 58 mm rolls.
- Pages per sheet applies when printing, but the preview still shows one page at a time.
- Color and copies depend on the driver honoring them.
- If you bundle the main process, keep this package external: it loads files from its own folder.

## Development

```sh
npm install
npm test
```

The end-to-end tests drive the real dialog with simulated printers, so they do not print anything.

## License

[MIT](LICENSE)
