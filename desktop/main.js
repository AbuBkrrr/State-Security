// State Security Admin (Windows): the Command Center / Super Admin portal in its own window.
// It loads the live server (no data is stored in the app itself); the address can be changed under File → Server address.
const { app, BrowserWindow, Menu, shell, session, ipcMain } = require("electron");
const fs = require("fs"),
  path = require("path");
const CFG = path.join(app.getPath("userData"), "config.json");
const DEF = "https://command.statesecurity.com.ng";
const read = () => {
  try {
    return JSON.parse(fs.readFileSync(CFG, "utf8"));
  } catch {
    return {};
  }
};
const server = () => String(read().server || DEF).replace(/\/$/, "");
let win;
function open() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: "State Security Admin",
    backgroundColor: "#eef2f6",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.loadURL(server() + "/admin/");
  // links to other sites (maps, street view, docs) open in the normal browser, never inside the admin window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(server())) shell.openExternal(url);
    return { action: url.startsWith(server()) ? "allow" : "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(server())) (e.preventDefault(), shell.openExternal(url));
  });
}
function settings() {
  const w = new BrowserWindow({ width: 480, height: 260, parent: win, modal: true, resizable: false, title: "Server address", webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true } });
  w.setMenu(null);
  w.loadFile("settings.html", { query: { server: server() } });
}
ipcMain.handle("save-server", (e, url) => {
  if (!/^https?:\/\/[^\s/]+/.test(url)) return "Enter a full address, e.g. https://command.example.com";
  fs.mkdirSync(path.dirname(CFG), { recursive: true });
  fs.writeFileSync(CFG, JSON.stringify({ ...read(), server: url.replace(/\/$/, "") }));
  BrowserWindow.fromWebContents(e.sender)?.close();
  win?.loadURL(server() + "/admin/");
  return "";
});
app.whenReady().then(() => {
  // microphone (push-to-talk, voice commands), camera (face check) and location only for the State Security server
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(String(d.requestingUrl || wc.getURL()).startsWith(server()) && ["media", "geolocation", "notifications", "clipboard-sanitized-write"].includes(perm)));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: "File", submenu: [{ label: "Server address…", click: settings }, { type: "separator" }, { role: "quit" }] },
      { label: "View", submenu: [{ role: "reload" }, { role: "forceReload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
      { label: "Go", submenu: [{ label: "Super Admin", click: () => win.loadURL(server() + "/admin/") }, { label: "Command Center", click: () => win.loadURL(server() + "/command/") }, { label: "Sign-up page", click: () => win.loadURL(server() + "/signup") }] },
    ]),
  );
  open();
});
app.on("window-all-closed", () => app.quit());
