const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const ADMIN_URL = 'https://www.luvia-decor.cz/#admin';
const TRUSTED_HOSTS = new Set(['www.luvia-decor.cz', 'luvia-decor.cz']);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    title: 'Luvia Decor – Administrace',
    autoHideMenuBar: true,
    backgroundColor: '#f7f3ee',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' && TRUSTED_HOSTS.has(target.hostname)) return { action: 'allow' };
      if (target.protocol === 'https:') void shell.openExternal(url);
    } catch { /* Ignore malformed URLs. */ }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    try {
      const target = new URL(url);
      if (target.protocol !== 'https:' || !TRUSTED_HOSTS.has(target.hostname)) {
        event.preventDefault();
        if (target.protocol === 'https:') void shell.openExternal(url);
      }
    } catch { event.preventDefault(); }
  });

  void win.loadURL(ADMIN_URL);
}

app.whenReady().then(() => {
  app.setAppUserModelId('cz.luviadecor.admin');
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
