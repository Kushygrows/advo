const { contextBridge, ipcRenderer } = require("electron");

// A small, explicit surface exposed only to advo.html -- nothing else from
// Node/Electron is reachable from the page (contextIsolation + sandbox stay
// on in main.js's BrowserWindow). This exists solely for the opt-in
// Settings > Updates panel: getVersion() reads the real installed version,
// check() asks main.js to look for a newer release (main.js decides
// whether that's a real auto-update check or an honest link-only check,
// depending on what this build can actually do), installNow() restarts
// into a downloaded update, and openUrl() opens an update link in the
// system browser -- the same "open externally, never inside the app"
// pattern main.js already uses for every other outbound link.
contextBridge.exposeInMainWorld("advoUpdater", {
  getVersion: () => ipcRenderer.invoke("advo-get-version"),
  check: () => ipcRenderer.send("advo-check-for-updates"),
  installNow: () => ipcRenderer.send("advo-install-update-now"),
  openUrl: (url) => ipcRenderer.send("advo-open-external", url),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("advo-update-status", handler);
    return () => ipcRenderer.removeListener("advo-update-status", handler);
  }
});
