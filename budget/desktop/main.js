import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../lib/app.js';

const PORT = Number(process.env.BUDGET_PORT) || 3000;
const URL_ = `http://127.0.0.1:${PORT}`;
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
let win, settingsWin, server;

app.setName('My Budget');
if (process.env.BUDGET_DATA) app.setPath('userData', process.env.BUDGET_DATA);
const configFile = () => join(app.getPath('userData'), 'settings.bin');

// Encrypted with your Windows sign-in, so another account can't read it.
function loadConfig() {
  if (!existsSync(configFile())) return null;
  const raw = readFileSync(configFile());
  return JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString());
}
function saveConfig(config) {
  const text = JSON.stringify(config);
  writeFileSync(configFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : text,
    { mode: 0o600 });
}

async function startServer(config) {
  if (server) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    server = null;
  }
  const next = createApp({
    password: config.password,
    secret: config.secret,
    dbPath: join(app.getPath('userData'), 'budget.db'),
    plaid: { clientId: config.clientId, secret: config.plaidSecret, env: config.plaidEnv },
    redirectUri: config.redirectUri,
  });
  await new Promise((ok, no) => {
    next.once('error', no);
    next.listen(PORT, '127.0.0.1', ok);
  });
  server = next;
}

function showMain() {
  if (win) return win.loadURL(URL_);
  win = new BrowserWindow({ width: 760, height: 900, title: 'My Budget', icon: here('../public/icon-512.png') });
  // Bank sign-in pages open in their own window; they get no access to this computer.
  win.webContents.setWindowOpenHandler(({ url }) => ({ action: url.startsWith('https:') ? 'allow' : 'deny' }));
  win.on('closed', () => { win = null; });
  return win.loadURL(URL_);
}

function showSettings() {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 520, height: 700, title: 'My Budget settings', icon: here('../public/icon-512.png'),
    webPreferences: { preload: here('preload.cjs') },
  });
  settingsWin.setMenu(null);
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.loadFile(here('settings.html'));
}

// Saved secrets are never sent back to the window, only whether they exist.
ipcMain.handle('settings:get', () => {
  const c = loadConfig();
  return {
    first: !c, clientId: c?.clientId ?? '', hasSecret: Boolean(c?.plaidSecret),
    plaidEnv: c?.plaidEnv ?? 'sandbox', redirectUri: c?.redirectUri ?? '',
  };
});

ipcMain.handle('settings:save', async (_event, form) => {
  const old = loadConfig();
  const password = form.password || old?.password || '';
  if (password.length < 12) return 'Choose a password of at least 12 characters.';
  if (password !== (form.password ? form.confirm : password)) return 'The two passwords do not match.';
  const config = {
    password,
    secret: old?.secret ?? randomBytes(32).toString('hex'),
    clientId: form.clientId.trim(),
    plaidSecret: form.plaidSecret.trim() || (form.clientId.trim() ? old?.plaidSecret ?? '' : ''),
    plaidEnv: form.plaidEnv === 'production' ? 'production' : 'sandbox',
    redirectUri: form.redirectUri.trim(),
  };
  try {
    await startServer(config);
  } catch (e) {
    return e.code === 'EADDRINUSE' ? inUse() : e.message;
  }
  saveConfig(config);
  await showMain();
  settingsWin?.close();
  return null;
});

const inUse = () => `Another program is using port ${PORT}. If start.bat's black window is open, close it and try again.`;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = win ?? settingsWin; w?.restore(); w?.focus(); });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'File', submenu: [{ label: 'Settings', click: showSettings }, { role: 'quit' }] },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { label: 'Help', submenu: [{ label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) }] },
    ]));
    try {
      const config = loadConfig();
      if (!config) return showSettings();
      await startServer(config);
      await showMain();
    } catch (e) {
      dialog.showErrorBox('My Budget could not start', e.code === 'EADDRINUSE' ? inUse() : e.message);
      app.quit();
    }
  });
}
