const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { setupPrintPreview } = require('electron-print-preview-dialog/main');

setupPrintPreview({
  // This example loads the build from disk. Use your URL if the app is hosted,
  // and 'http://localhost:4200' while developing with `ng serve`.
  allowedOrigins: ['file://'],
});

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 1100, height: 760 });
  return window.loadFile(path.join(__dirname, 'dist/browser/index.html'));
});

app.on('window-all-closed', () => app.quit());
