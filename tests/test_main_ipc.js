"use strict";
// Plain-Node mock harness for main.js's Electron-specific, security-sensitive
// logic (IPC sender validation, auto-updater config, unhandled-rejection
// handling) -- exercises the REAL main.js file, with 'electron' and
// 'electron-updater' faked out via Node's module loader, so this needs no
// Electron runtime and no npm install. Run with: node tests/test_main_ipc.js
//
// Why this exists: the 2026-08-23 auto-updater/IPC-hardening fix
// (isTrustedSender on all 4 ipcMain handlers, autoInstallOnAppQuit false,
// checkForUpdates().catch()) shipped with zero behavioral test coverage --
// `node --check` only verifies syntax, and the Playwright regression suite
// only ever loads advo.html as a plain page, never main.js. Added per the
// Platform Architecture & Tool Suite Planning chat's 2026-08-23 handoff
// (see "ARCC -- Team Status Board"), which specifically recommended this
// over a full Playwright-Electron E2E test because this sandbox has no
// network access to install/run real Electron -- same blind spot that let
// the package.json `draft: true` schema bug ship on 2026-08-20. A mock
// harness like this one is verifiable right here, in sandbox, pre-push.
//
// No real network calls happen anywhere in this file -- global.fetch is
// stubbed before main.js loads, same reasoning as everything else here.

const path = require("path");
const Module = require("module");

let passed = 0;
function check(label, cond) {
  if (!cond) throw new Error("FAILED: " + label);
  passed++;
  console.log("PASSED: " + label);
}

// ---------- Fakes for everything main.js touches from 'electron' ----------

const sentMessages = []; // {channel, payload} sent to the fake window's webContents
const ipcHandlers = {}; // channel -> fn registered via ipcMain.handle
const ipcListeners = {}; // channel -> fn registered via ipcMain.on
const openedUrls = [];

const mainFrameToken = { __mainFrame: true }; // identity stand-in for "the real window's main frame"
let fakeWin = null;
let permissionHandler = null;

class FakeWebContents {
  constructor() {
    this.mainFrame = mainFrameToken;
  }
  send(channel, payload) {
    sentMessages.push({ channel, payload });
  }
  setWindowOpenHandler(fn) {
    this._windowOpenHandler = fn;
  }
}

class FakeBrowserWindow {
  constructor(opts) {
    this._opts = opts;
    this.webContents = new FakeWebContents();
    this._destroyed = false;
    fakeWin = this; // main.js only ever creates one window in this test
  }
  loadFile() {}
  isDestroyed() {
    return this._destroyed;
  }
  static getAllWindows() {
    return fakeWin ? [fakeWin] : [];
  }
}

const fakeApp = {
  isPackaged: true, // flipped mid-test to exercise the dev-mode branch
  whenReady: () => Promise.resolve(),
  getVersion() {
    return "1.0.0";
  },
  on() {}, // 'activate' -- not exercised here, main.js's own createWindow() covers it structurally
};

const fakeSession = {
  defaultSession: {
    setPermissionRequestHandler(fn) {
      permissionHandler = fn;
    },
  },
};

const fakeShell = {
  openExternal(url) {
    openedUrls.push(url);
  },
};

const fakeIpcMain = {
  handle(channel, fn) {
    ipcHandlers[channel] = fn;
  },
  on(channel, fn) {
    ipcListeners[channel] = fn;
  },
};

// main.js only ever calls autoUpdater.on(...) to register listeners in this
// test -- it never needs to actually emit them, just to observe the
// config/behavior main.js sets on the object itself.
function makeFakeAutoUpdater() {
  return {
    autoDownload: undefined,
    autoInstallOnAppQuit: undefined,
    _listeners: {},
    _quitAndInstallCalled: false,
    on(event, cb) {
      this._listeners[event] = cb;
    },
    checkForUpdates: () => Promise.reject(new Error("simulated checkForUpdates failure (test harness)")),
    quitAndInstall() {
      this._quitAndInstallCalled = true;
    },
  };
}
const fakeAutoUpdater = makeFakeAutoUpdater();

// Stub global.fetch so checkForUpdatesManual() (the .catch() fallback)
// never makes a real network call -- it has its own try/catch, so a
// rejected fetch just becomes an ordinary {state:"error"} status, exactly
// like a real offline/unreachable-GitHub condition would.
const realFetch = global.fetch;
global.fetch = async () => {
  throw new Error("simulated network failure (test harness -- no real network calls)");
};

// Intercept require('electron') and require('electron-updater') so the
// REAL main.js (required unmodified, below) gets these fakes instead of
// trying to load the actual packages -- neither is installed in this
// sandbox, by design.
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") {
    return {
      app: fakeApp,
      BrowserWindow: FakeBrowserWindow,
      shell: fakeShell,
      session: fakeSession,
      ipcMain: fakeIpcMain,
    };
  }
  if (request === "electron-updater") {
    return { autoUpdater: fakeAutoUpdater };
  }
  return realLoad.apply(this, arguments);
};

// Force detectSelfUpdateCapable() -> true on whichever platform this
// actually runs on, so the real-auto-updater branch (the one containing
// the checkForUpdates().catch() line under test) is reachable.
// detectSelfUpdateCapable() isn't exported, so an env var is the only
// lever available without editing main.js's own logic. CI's test job
// runs on ubuntu-latest, so the linux/AppImage branch is what actually
// matters there; win32 is handled too for anyone running this locally on
// Windows. darwin is never self-update-capable in main.js today (no macOS
// builds exist for this app), so that check is skipped there rather than
// faked into a code path the app can never actually take.
if (process.platform === "linux") {
  process.env.APPIMAGE = "/fake/Advo.AppImage";
} else if (process.platform === "win32") {
  delete process.env.PORTABLE_EXECUTABLE_FILE;
  delete process.env.PORTABLE_EXECUTABLE_DIR;
}
const selfUpdateCapableOnThisPlatform = process.platform === "linux" || process.platform === "win32";

// ---------- Load the real main.js ----------

const mainJsPath = path.join(__dirname, "..", "main.js");
require(mainJsPath);
// NOTE: do NOT restore Module._load here. main.js's top-level
// app.whenReady().then(...) callback -- which is what actually calls
// initUpdater(), which is what calls require("electron-updater") -- runs
// later, as a microtask, not during this synchronous require() call. The
// interception has to stay live until that callback has actually run, or
// the real (uninstalled) electron-updater package fails to load and
// main.js's own try/catch silently falls back to autoUpdater = null,
// which was caught by this exact test failing (autoInstallOnAppQuit) the
// first time this harness was written -- worth leaving this note so
// nobody "cleans up" the ordering later and reintroduces it.

(async () => {
  try {
    // main.js's top-level app.whenReady().then(...) is a microtask --
    // setImmediate is a macrotask, so by the time this fires, that
    // callback (session setup, createWindow, initUpdater, ipcMain
    // registration) has already run.
    await new Promise((resolve) => setImmediate(resolve));
    Module._load = realLoad; // safe to restore now that initUpdater() has run

    check("a window was created and initUpdater() ran", !!fakeWin);
    check("the clipboard permission handler was registered", typeof permissionHandler === "function");
    check("advo-get-version handler was registered", typeof ipcHandlers["advo-get-version"] === "function");
    check("advo-check-for-updates listener was registered", typeof ipcListeners["advo-check-for-updates"] === "function");
    check("advo-install-update-now listener was registered", typeof ipcListeners["advo-install-update-now"] === "function");
    check("advo-open-external listener was registered", typeof ipcListeners["advo-open-external"] === "function");

    // ---- (1) autoInstallOnAppQuit must be false (2026-08-23 fix) ----
    check("autoUpdater.autoInstallOnAppQuit is false", fakeAutoUpdater.autoInstallOnAppQuit === false);

    // ---- (2) isTrustedSender: all 4 IPC handlers reject an untrusted
    // sender and accept one whose senderFrame matches the real window ----
    const trustedEvent = { senderFrame: mainFrameToken };
    const untrustedEvent = { senderFrame: { __mainFrame: false } };

    check(
      "advo-get-version returns the real version for a trusted sender",
      ipcHandlers["advo-get-version"](trustedEvent) === "1.0.0"
    );
    check(
      "advo-get-version returns null for an untrusted sender",
      ipcHandlers["advo-get-version"](untrustedEvent) === null
    );

    openedUrls.length = 0;
    ipcListeners["advo-open-external"](untrustedEvent, "https://example.com/should-not-open");
    check("advo-open-external does nothing for an untrusted sender", openedUrls.length === 0);
    ipcListeners["advo-open-external"](trustedEvent, "https://example.com/should-open");
    check(
      "advo-open-external opens the URL for a trusted sender",
      openedUrls.length === 1 && openedUrls[0] === "https://example.com/should-open"
    );

    fakeAutoUpdater._quitAndInstallCalled = false;
    ipcListeners["advo-install-update-now"](untrustedEvent);
    check(
      "advo-install-update-now does nothing for an untrusted sender",
      fakeAutoUpdater._quitAndInstallCalled === false
    );
    ipcListeners["advo-install-update-now"](trustedEvent);
    check(
      "advo-install-update-now calls quitAndInstall for a trusted sender",
      fakeAutoUpdater._quitAndInstallCalled === true
    );

    sentMessages.length = 0;
    ipcListeners["advo-check-for-updates"](untrustedEvent);
    check(
      "advo-check-for-updates sends no status at all for an untrusted sender",
      sentMessages.length === 0
    );

    // dev-mode branch doubles as proof a TRUSTED advo-check-for-updates
    // call is actually let through (a regression here would silently
    // break isTrustedSender's very next neighbor, not just this feature).
    fakeApp.isPackaged = false;
    sentMessages.length = 0;
    ipcListeners["advo-check-for-updates"](trustedEvent);
    check(
      "advo-check-for-updates reports dev-mode for a trusted sender when unpackaged",
      sentMessages.some((m) => m.channel === "advo-update-status" && m.payload.state === "dev-mode")
    );
    fakeApp.isPackaged = true;

    // ---- (3) checkForUpdates().catch() must prevent an unhandled
    // rejection, and the fallback it chains to must actually run ----
    if (selfUpdateCapableOnThisPlatform) {
      let unhandledRejectionSeen = false;
      const onUnhandled = () => {
        unhandledRejectionSeen = true;
      };
      process.once("unhandledRejection", onUnhandled);

      sentMessages.length = 0;
      ipcListeners["advo-check-for-updates"](trustedEvent);
      // checkForUpdates() rejects asynchronously -- give its .catch() (and
      // the fallback it calls) a real turn of the event loop first.
      await new Promise((resolve) => setTimeout(resolve, 50));

      process.removeListener("unhandledRejection", onUnhandled);
      check(
        "checkForUpdates().catch() prevents an unhandled promise rejection",
        unhandledRejectionSeen === false
      );
      check(
        "the .catch() fallback (checkForUpdatesManual) actually ran",
        sentMessages.some((m) => m.channel === "advo-update-status" && m.payload.state === "checking")
      );
      check(
        "checkForUpdatesManual's own try/catch turns the stubbed fetch failure into a plain error status, not a crash",
        sentMessages.some((m) => m.channel === "advo-update-status" && m.payload.state === "error")
      );
    } else {
      console.log(
        "SKIPPED: checkForUpdates().catch() check -- platform '" +
          process.platform +
          "' is never routed through the real auto-updater by detectSelfUpdateCapable()"
      );
    }

    console.log("");
    console.log("ALL " + passed + " main.js IPC/updater tests passed.");
    global.fetch = realFetch;
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    console.error("FAILED after " + passed + " passing checks.");
    global.fetch = realFetch;
    process.exit(1);
  }
})();
