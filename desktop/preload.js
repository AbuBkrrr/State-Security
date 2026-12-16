const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cfg", { save: (u) => ipcRenderer.invoke("save-server", u) });
