// Codexus Pixel desktop shell for Windows, macOS and Linux.
const { app, BrowserWindow, Menu, shell, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const isMac = process.platform === 'darwin';
let win = null;
let pendingFile = null;

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', cxp: 'application/json' };

function fileFromArgs(argv) {
  return argv.slice(1).find((a) => !a.startsWith('-') && /\.(png|jpe?g|webp|gif|bmp|cxp)$/i.test(a) && fs.existsSync(a)) || null;
}

function sendFile(filePath) {
  if (!filePath) return;
  if (!win || win.webContents.isLoading()) { pendingFile = filePath; return; }
  const ext = path.extname(filePath).slice(1).toLowerCase();
  win.webContents.send('open-file', {
    name: path.basename(filePath),
    type: MIME[ext] || 'application/octet-stream',
    data: fs.readFileSync(filePath).toString('base64'),
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1424',
    title: 'Codexus Pixel',
    icon: nativeImage.createFromPath(path.join(__dirname, '..', 'dist', 'icons', 'icon-512.png')),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.webContents.on('did-finish-load', () => {
    if (pendingFile) { const f = pendingFile; pendingFile = null; sendFile(f); }
  });
  // External links open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// The editor has its own menus. macOS still needs an app menu for Quit, Hide and native paste.
Menu.setApplicationMenu(isMac
  ? Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'Edit', submenu: [{ role: 'paste' }] },
    { role: 'windowMenu' },
  ])
  : null);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    sendFile(fileFromArgs(argv));
  });
  app.on('open-file', (e, filePath) => { e.preventDefault(); sendFile(filePath); });
  app.whenReady().then(() => {
    createWindow();
    pendingFile = pendingFile || fileFromArgs(process.argv);
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
