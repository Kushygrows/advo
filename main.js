const { app, BrowserWindow, shell, session, ipcMain } = require("electron");
const path = require("path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 900,
    minWidth: 720,
    minHeight: 600,
    title: "Advo",
    icon: path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#1a1a1c",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js")
    }
  });

  win.loadFile(path.join(__dirname, "advo.html"));

  // Anything that tries to open a new window/tab (search-engine queries,
  // source citation links, the "Look up a source" link, the tutorial
  // video) should open in the user's normal system browser or default
  // app instead of inside Advo.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Same http(s)-only allowlist principle applied everywhere else external
    // URLs reach shell.openExternal (see advo-open-external below) -- a
    // window.open() call is just as capable of handing us a javascript:
    // or file: URL as any other source, so it gets the same check.
    if (typeof url === "string" && /^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  return win;
}

// ---------- APP UPDATES (opt-in from the renderer, never triggered here) ----------
// advo.html's Settings > Updates panel is the only thing that ever asks for
// a check (either the user clicked "Check now", or they've explicitly
// turned on the auto-check-on-launch toggle) -- main.js never phones home
// on its own. That keeps the opt-in decision entirely where Kushy put it:
// in the one place Advo already stores user preferences.
//
// Not every build of Advo can actually self-update. electron-updater's
// Windows support targets an NSIS-installed app; the portable .exe has no
// installed-app registry entry to update in place. Its Linux support
// targets AppImage; a .deb install is managed by the system's own package
// manager, not by the app itself. Trying the real auto-updater against a
// build type it doesn't support just throws -- so builds that can't
// self-update are routed straight to an honest "here's a link" check
// instead of a broken auto-update attempt. This detection is best-effort,
// not guaranteed airtight for every edge case (see detectSelfUpdateCapable
// below) -- so the real auto-update attempt is also wrapped so ANY error
// falls back to the same honest link-check instead of leaving the user
// with a bare failure.
const GITHUB_REPO = "Kushygrows/advo";

function detectSelfUpdateCapable() {
  if (process.platform === "win32") {
    // electron-builder sets these for a portable build so the app can find
    // its own path at runtime -- their presence is what marks this as
    // portable rather than an NSIS install.
    return !(process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR);
  }
  if (process.platform === "linux") {
    // Set by the AppImage runtime itself when running from inside a real
    // .AppImage -- absent for a .deb install (or when running unpackaged).
    return !!process.env.APPIMAGE;
  }
  return false;
}

function isNewerVersion(latestTag, currentVersion) {
  const clean = (s) => String(s || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const a = clean(latestTag), b = clean(currentVersion);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

// activeWin tracks whichever window is currently open, so the update
// status events (which can arrive at any time, asynchronously, after a
// check kicks off) always go to a real window rather than one that was
// already captured and possibly closed. initUpdater() below registers all
// the ipcMain listeners exactly once at startup -- NOT per-window -- since
// ipcMain.handle() throws if a second handler is registered for the same
// channel, and ipcMain.on() would otherwise silently stack a duplicate
// listener (double network calls, doubled status events) if this ever ran
// more than once, e.g. via the `activate` handler after all windows closed.
let activeWin = null;

// The "can't self-update" fallback, and also the safety net when the real
// auto-updater errors out for any reason. Uses Electron's bundled global
// fetch (Node 18+) against GitHub's public REST API -- no auth, no extra
// dependency. Never throws to the caller: any failure here is reported to
// the renderer as a plain "couldn't check" status instead of crashing
// anything, since a stale/unreachable network is an expected, ordinary
// condition for an offline-first app, not a bug.
async function checkForUpdatesManual() {
  if (!activeWin) return;
  activeWin.webContents.send("advo-update-status", { state: "checking" });
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" }
    });
    if (!res.ok) throw new Error("GitHub API error " + res.status);
    const data = await res.json();
    const latestTag = data.tag_name || "";
    if (isNewerVersion(latestTag, app.getVersion())) {
      if (activeWin) activeWin.webContents.send("advo-update-status", {
        state: "available-manual",
        version: latestTag.replace(/^v/i, ""),
        url: data.html_url || `https://github.com/${GITHUB_REPO}/releases/latest`
      });
    } else if (activeWin) {
      activeWin.webContents.send("advo-update-status", { state: "not-available" });
    }
  } catch (e) {
    if (activeWin) activeWin.webContents.send("advo-update-status", { state: "error", message: String((e && e.message) || e) });
  }
}

function initUpdater() {
  let autoUpdater = null;
  try {
    autoUpdater = require("electron-updater").autoUpdater;
  } catch (e) {
    // electron-updater failed to load for some reason -- fall back to
    // "not self-update-capable" for this whole session rather than let it
    // take the app down.
    autoUpdater = null;
  }

  const sendStatus = (status) => { if (activeWin) activeWin.webContents.send("advo-update-status", status); };

  // Standard Electron IPC hardening (per Electron's own security checklist):
  // confirm a privileged message actually came from advo.html's own main
  // frame, not some other frame that found its way into this renderer.
  // Advo never loads iframes/webviews today so practical risk is low, but
  // this is cheap defense-in-depth against that changing later without
  // anyone remembering to add this check then.
  const isTrustedSender = (event) =>
    !!(activeWin && !activeWin.isDestroyed() && event.senderFrame === activeWin.webContents.mainFrame);

  if (autoUpdater) {
    autoUpdater.autoDownload = true;
    // Never install on a normal app quit -- Advo's whole update philosophy
    // (see the Settings > Updates panel and advo-instructions.md) is
    // "suggest, never silently decide." Downloading in the background is
    // fine since nothing changes on disk yet, but installing an update the
    // moment Kushy happens to close the app -- without ever clicking
    // "Restart & Install" -- would be exactly the kind of silent decision
    // this app promises not to make.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on("checking-for-update", () => sendStatus({ state: "checking" }));
    autoUpdater.on("update-not-available", () => sendStatus({ state: "not-available" }));
    autoUpdater.on("update-available", (info) => sendStatus({ state: "available-auto", version: info && info.version }));
    autoUpdater.on("download-progress", (p) => sendStatus({ state: "available-auto", percent: p && p.percent }));
    autoUpdater.on("update-downloaded", (info) => sendStatus({ state: "downloaded", version: info && info.version }));
    autoUpdater.on("error", () => {
      // Real auto-update path failed (unsupported build type we didn't
      // detect correctly, network issue mid-download, unsigned-installer
      // quirk, etc.) -- fall back to the honest link check instead of
      // leaving the user looking at a dead end.
      checkForUpdatesManual();
    });
  }

  ipcMain.handle("advo-get-version", (event) => {
    if (!isTrustedSender(event)) return null;
    return app.getVersion();
  });

  ipcMain.on("advo-check-for-updates", (event) => {
    if (!isTrustedSender(event)) return;
    if (!app.isPackaged) {
      // This is expected, ordinary state (every `npm start` / `electron .`
      // run is unpackaged), not a failure -- give it its own status instead
      // of overloading "error", so the renderer doesn't tell a developer to
      // go check their internet connection when the real reason is just
      // "you're running the dev build."
      sendStatus({ state: "dev-mode" });
      return;
    }
    if (autoUpdater && detectSelfUpdateCapable()) {
      try {
        // checkForUpdates() returns a Promise -- a synchronous try/catch
        // alone won't catch an async rejection, so that's also chained
        // here. (The 'error' event listener above likely covers the same
        // failure in practice, but leaving the returned promise unhandled
        // is still an unhandled-rejection risk worth closing off.)
        autoUpdater.checkForUpdates().catch(() => checkForUpdatesManual());
      } catch (e) {
        checkForUpdatesManual();
      }
    } else {
      checkForUpdatesManual();
    }
  });

  ipcMain.on("advo-install-update-now", (event) => {
    if (!isTrustedSender(event)) return;
    if (autoUpdater) autoUpdater.quitAndInstall();
  });

  // Same http(s)-only allowlist principle advo.html already applies to
  // links it renders from external data -- this URL comes from GitHub's
  // API response, not a hardcoded constant, so it gets the same check
  // before shell.openExternal ever sees it.
  ipcMain.on("advo-open-external", (event, url) => {
    if (!isTrustedSender(event)) return;
    if (typeof url === "string" && /^https:\/\//.test(url)) shell.openExternal(url);
  });
}

app.whenReady().then(() => {
  // Advo is a single trusted local app you launch yourself, not a random
  // website — allow the clipboard permissions its Copy buttons rely on
  // without popping a permission prompt every time.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(["clipboard-read", "clipboard-sanitized-write"].includes(permission));
  });

  activeWin = createWindow();
  initUpdater();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) activeWin = createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
