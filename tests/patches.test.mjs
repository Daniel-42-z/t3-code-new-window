import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import {
  applyAppMenuNewWindowPatch,
  applyDesktopWindowMultiPatch,
  applyElectronWindowMultiPatch,
  applyPreviewManagerMultiPatch,
  applySecondInstancePatch,
  applyWindowIpcMultiPatch,
  applyWindowShortcutNewWindowPatch,
} from "../scripts/patches/descriptors.mjs";
import {
  applySpanEdits,
  findMatchingDelimiter,
  sliceModule,
  splitTopLevelArrayElements,
  splitTopLevelTernary,
} from "../scripts/patches/js-match.mjs";
import { patchDesktopAppDir } from "../scripts/patch-bundle.mjs";

const MAIN_FIXTURE = `"use strict";
const some = (v) => ({ _tag: "Some", value: v });
const none$1 = () => ({ _tag: "None" });
const isNone = (o) => o._tag === "None";
const isSome = (o) => o._tag === "Some";
const fn = (_name) => (f) => f;
const fnUntraced = (f) => f;
const gen = (f) => Object.assign(f, { pipe: () => f });
const make$88 = (v) => v;
const get$4 = (r) => r;
const set$2 = () => {};
const update$2 = (ref, updater) => updater(ref);
const sync = (f) => f;
const suspend$3 = (f) => f();
const asVoid = (x) => x;
const pipe = (x) => x;
const withSpan$2 = () => (x) => x;
const catchCause$2 = /*#__PURE__*/ dual(2, (self, f) => catchCauseUnary(self, f));
const logWarning$5 = () => {};
const mainWindowMutex = { withPermits: () => (x) => x };
const ElectronWindow = { of: (x) => x };
const DesktopWindow = { of: (x) => x };
const DesktopApplicationMenu = { of: (x) => x };

function makeElectronWindow(electron, auxiliaryWindows, mainWindowRef) {
  return ElectronWindow.of({
    main: mainWindowRef,
    currentMainOrFirst: none$1(),
    focusedMainOrFirst: none$1(),
    setMain: fn("ElectronWindow.setMain")(function(window) {
      return set$2(mainWindowRef, some(window));
    }),
    clearMain: fn("ElectronWindow.clearMain")(function(window) {
      return update$2(mainWindowRef, (current) => {
        if (isNone(current)) return current;
        if (isSome(window) && current.value !== window.value) return current;
        return none$1();
      });
    }),
  });
}

function* makePreviewManager(electron) {
  const annotationThemeRef = yield* make$88(DEFAULT_ANNOTATION_THEME);
  const annotationSendEnabled = new Map();
  const mainWindowRef = yield* make$88(none$1());
  let frameCaptureWindowOpen = true;
  let currentMainWindow;
  let mainWindowCleanupFiber;
  const setFrameCaptureBackgroundThrottling = fnUntraced(function* (enabled) {
    const mainWindow = yield* get$4(mainWindowRef);
    if (isNone(mainWindow)) return;
    yield* setWindowBackgroundThrottling(mainWindow.value, enabled);
  });
  const setMainWindow = fn("PreviewManager.setMainWindow")(function* (window) {
    yield* set$2(mainWindowRef, some(window));
    currentMainWindow = window;
    frameCaptureWindowOpen = true;
    window.once("closed", () => {
      if (currentMainWindow !== window) return;
      currentMainWindow = void 0;
      frameCaptureWindowOpen = false;
      mainWindowCleanupFiber = runFork(all$1([closeAllPictureInPicture(), stopAllRecordings()], {
        concurrency: "unbounded",
        discard: true
      }).pipe(ignore$1));
    });
  });
  const registerWebviewUnlocked = fn("PreviewManager.registerWebviewUnlocked")(function* (tabId, webContentsId) {
    const wc = electron.webContents.fromId(webContentsId);
    const mainWindow = yield* get$4(mainWindowRef);
    if (!wc || wc.isDestroyed() || wc.getType() !== "webview" || isSome(mainWindow) && wc.hostWebContents !== mainWindow.value.webContents) {
      return "not-found";
    }
    return "ok";
  });
  function pickElement(tabId, wc, voice) {
    const onVoiceEvent = (_event, value) => {
      runFork(gen(function* () {
        const window = yield* get$4(mainWindowRef);
        if (isNone(window) || window.value.isDestroyed()) return;
        yield* attempt({
          operation: "annotationVoice.forward",
          tabId
        }, () => window.value.webContents.send(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded.value)).pipe(ignore$1);
      }));
    };
    return onVoiceEvent;
  }
  return { setMainWindow, registerWebviewUnlocked, pickElement, setFrameCaptureBackgroundThrottling };
}

function makeWindowIpc(electron, ElectronWindow) {
  const makeIpcMethod = (x) => x;
  const pasteAsText = makeIpcMethod({
    channel: PASTE_AS_TEXT_CHANNEL,
    payload: Undefined,
    result: Void,
    handler: fn("desktop.ipc.window.pasteAsText")(function* (_input, event) {
      const window = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(window) || window.value.isDestroyed() || window.value.webContents.id !== event.sender.id) return;
      const focused = electron.webContents.getFocusedWebContents();
      if (focused && !focused.isDestroyed() && electron.BrowserWindow.fromWebContents(focused) === window.value) focused.paste();
    })
  });
  const revealWindow = makeIpcMethod({
    channel: REVEAL_WINDOW_CHANNEL,
    payload: Undefined,
    result: Void,
    handler: fn("desktop.ipc.window.revealWindow")(function* (_input, event) {
      const electronWindow = yield* ElectronWindow;
      const window = yield* electronWindow.main;
      if (event === void 0 || isNone(window) || window.value.webContents.id !== event.sender.id) return;
      yield* electronWindow.reveal(window.value);
    })
  });
  const syncHtmlFullscreen = makeIpcMethod({
    channel: SYNC_HTML_FULLSCREEN_CHANNEL,
    payload: Boolean$2,
    result: Void,
    handler: fn("desktop.ipc.window.syncHtmlFullscreen")(function* (fullscreen, event) {
      const main = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(main) || main.value.isDestroyed() || main.value.webContents.id !== event.sender.id) return;
      const window = main.value;
    })
  });
  return { pasteAsText, revealWindow, syncHtmlFullscreen };
}

function makeDesktopWindow() {
  let backendHasStarted = false;
  let mainClosedDuringStartup = false;
  const pendingMainReveals = /* @__PURE__ */ new WeakMap();
  const currentMainWindow = electronWindow.currentMainOrFirst.pipe(flatMap$1(withoutSplash));
  const revealMain = (w) => w;
  let flushMainWindowBounds = () => {};
  const createWindow = fn("desktop.window.createWindow")(function* () {
    const initialBounds = { x: 100, y: 100, width: 1100, height: 780 };
    const persistedBounds = initialBounds;
    const restoredPersistedBounds = persistedBounds !== null && initialBounds === persistedBounds;
    if (persistedBounds !== null && initialBounds === DEFAULT_MAIN_WINDOW_SIZE) yield* logWindowWarning("saved main window bounds could not be restored; using defaults");
    if (yield* get$4(desktopState.quitting)) return none$1();
    const window = yield* electronWindow.create({
      ...initialBounds,
      minWidth: 400,
    });
    window.webContents.on("before-input-event", (event, input) => {
      quitShortcutHandler(event, input);
      window.webContents.setIgnoreMenuShortcuts((environment.platform === "darwin" ? input.meta : input.control) && !input.alt && !input.shift && input.key.toLowerCase() === "w");
    });
    window.on("closed", () => {
      if (!backendHasStarted) mainClosedDuringStartup = true;
      clearDevelopmentLoadRetry();
      clearBoundsPersist();
      runPromise(electronWindow.clearMain(some(window)));
    });
    return some(window);
  });
  const createMain = gen(function* () {
    const window = yield* createWindow();
    if (isSome(window)) {
      yield* electronWindow.setMain(window.value);
      mainClosedDuringStartup = false;
      yield* logWindowInfo("main window created");
    }
    return window;
  }).pipe(withSpan$2("desktop.window.createMain"));
  return DesktopWindow.of({
    createMain: createMain.pipe(flatMap$1(requireWindow)),
    zoomMain: fn("desktop.window.zoomMain")(function* (direction) {
      yield* annotateCurrentSpan({ direction });
      const window = yield* electronWindow.main;
      if (isNone(window) || window.value.isDestroyed()) return;
      yield* zoomWindow(window.value, direction);
    }),
    runMainContentsCommand: fn("desktop.window.runMainContentsCommand")(function* (command) {
      yield* annotateCurrentSpan({ command });
      const window = yield* electronWindow.main;
      if (isNone(window) || window.value.isDestroyed()) return;
      const webContents = window.value.webContents;
      if (command === "reload") webContents.reload();
      else if (command === "forceReload") webContents.reloadIgnoringCache();
      else webContents.toggleDevTools();
    }),
  });
}

function makeClerk() {
  let handleSecondInstance;
  handleSecondInstance = (argv) => {
    if (argv?.some((value) => startProviderAuthHandoff(value) || resumeProviderAuth(value) || openAppLink(value))) return;
    runPromise(gen(function* () {
      const mainWindow = yield* electronWindow.currentMainOrFirst;
      if (isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
    }));
  };
  return handleSecondInstance;
}

function makeMenu(environment) {
  const settingsClick = () => {
    runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
  };
  const template = [];
  template.push({
    label: "File",
    submenu: [
      ...environment.platform === "darwin" ? [] : [{
        label: "Settings...",
        accelerator: "CmdOrCtrl+,",
        click: settingsClick
      }, { type: "separator" }],
      {
        label: "Close Developer Tools",
        accelerator: "CmdOrCtrl+W",
        visible: false,
        click: () => {}
      },
      environment.platform === "darwin" ? {
        label: "Close Window",
        click: (_item, window) => window?.close()
      } : { role: "quit" }
    ]
  });
  return template;
}
`;

test("all patch descriptors apply cleanly and are idempotent", () => {
  const descriptors = [
    applyElectronWindowMultiPatch,
    applyPreviewManagerMultiPatch,
    applyWindowIpcMultiPatch,
    applyDesktopWindowMultiPatch,
    applySecondInstancePatch,
    applyAppMenuNewWindowPatch,
    applyWindowShortcutNewWindowPatch,
  ];

  let source = MAIN_FIXTURE;
  for (const apply of descriptors) {
    const first = apply(source);
    assert.equal(first.status, "applied", `expected applied for ${apply.name}`);
    const second = apply(first.content);
    assert.equal(second.status, "already-applied", `expected already-applied for ${apply.name}`);
    assert.equal(second.content, first.content);
    source = first.content;
  }

  // Ensure patched DesktopWindow exposes openNewWindow and uses focusedMainWindow
  assert.match(source, /openNewWindow:\s*openNewWindow\.pipe\(asVoid\)/);
  assert.match(source, /const window = yield\* __t3FocusedMainWindow;/);
  // Ensure File menu includes New Window with Ctrl+Alt+N and Close Window
  assert.match(source, /label:\s*"New Window",\s*accelerator:\s*"CmdOrCtrl\+Alt\+N"/);
  assert.match(source, /label:\s*"Close Window"/);
});

test("applyElectronWindowMultiPatch promotes another live non-auxiliary window on clearMain", () => {
  const res = applyElectronWindowMultiPatch(MAIN_FIXTURE);
  assert.equal(res.status, "applied");

  const win1 = { id: 1, isDestroyed: () => false };
  const win2 = { id: 2, isDestroyed: () => false };
  const aux = { id: 3, isDestroyed: () => false };
  const auxSet = new WeakSet([aux]);

  const ctx = {
    dual: (_n, f) => f,
    catchCauseUnary: () => {},
    electron: { BrowserWindow: { getAllWindows: () => [win1, win2, aux] } },
    auxiliaryWindows: auxSet,
  };
  vm.runInNewContext(res.content, ctx);

  const svc = ctx.makeElectronWindow(ctx.electron, auxSet, { _tag: "Some", value: win1 });
  const next = svc.clearMain({ _tag: "Some", value: win1 });
  assert.equal(next._tag, "Some");
  assert.equal(next.value, win2);

  // When only auxiliary or destroyed windows remain, clearMain returns None.
  const win2Destroyed = { id: 2, isDestroyed: () => true };
  ctx.electron.BrowserWindow.getAllWindows = () => [win1, win2Destroyed, aux];
  const empty = svc.clearMain({ _tag: "Some", value: win1 });
  assert.equal(empty._tag, "None");
});

test("applySecondInstancePatch routes --t3code-new-window and --new-window to openNewWindow", () => {
  const res = applySecondInstancePatch(MAIN_FIXTURE);
  assert.equal(res.status, "applied");

  const calls = [];
  const ctx = {
    dual: (_n, f) => f,
    catchCauseUnary: () => {},
    startProviderAuthHandoff: () => false,
    resumeProviderAuth: () => false,
    openAppLink: () => false,
    logWarning$5: () => {},
    catchCause$2: () => (eff) => eff,
    runPromise: (g) => {
      const it = g();
      let step = it.next();
      while (!step.done) {
        step = it.next(step.value);
      }
    },

    electronWindow: {
      currentMainOrFirst: {
        *[Symbol.iterator]() {
          return { _tag: "Some", value: "win1" };
        },
      },
      reveal: (w) => ({
        *[Symbol.iterator]() {
          calls.push(["reveal", w]);
        },
      }),
    },
  };
  ctx.__recordOpenNewWindow = () => calls.push("openNewWindow");
  vm.runInNewContext(res.content + "\nDesktopWindow[Symbol.iterator] = function* () { return { openNewWindow: { *[Symbol.iterator]() { __recordOpenNewWindow(); } } }; };", ctx);
  const handler = ctx.makeClerk();

  handler(["t3code-desktop", "--t3code-new-window"]);
  assert.deepEqual(calls.splice(0), ["openNewWindow"]);

  handler(["t3code-desktop", "--new-window"]);
  assert.deepEqual(calls.splice(0), ["openNewWindow"]);

  handler(["t3code-desktop"]);
  assert.deepEqual(calls.splice(0), [["reveal", "win1"]]);
});

test("applyAppMenuNewWindowPatch supports custom accelerator and Linux File menu entries", () => {
  const res = applyAppMenuNewWindowPatch(MAIN_FIXTURE, {
    shortcutAccelerator: "CmdOrCtrl+Alt+N",
  });
  assert.equal(res.status, "applied");

  const ctx = { dual: (_n, f) => f, catchCauseUnary: () => {} };
  vm.runInNewContext(res.content, ctx);
  const tpl = ctx.makeMenu({ platform: "linux" });
  const fileMenu = tpl.find((item) => item.label === "File");
  assert.ok(fileMenu);
  assert.equal(fileMenu.submenu[0].label, "New Window");
  assert.equal(fileMenu.submenu[0].accelerator, "CmdOrCtrl+Alt+N");
  assert.equal(fileMenu.submenu.at(-2).label, "Close Window");
  assert.equal(fileMenu.submenu.at(-1).role, "quit");
});

test("patchDesktopAppDir handles drift gracefully when non-strict and fails when strict", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3code-patch-test-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "dist-electron"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ version: "0.1.99" }));
    fs.writeFileSync(path.join(tmpDir, "dist-electron/main.cjs"), "// drifted upstream\n");

    const reportPath = path.join(tmpDir, "patch-report.json");
    const report = patchDesktopAppDir({
      appDir: tmpDir,
      reportPath,
      enableDesktopAction: true,
      enableShortcut: true,
      strict: false,
    });
    assert.equal(report.appVersion, "0.1.99");
    assert.equal(report.patches.find((p) => p.id === "second-instance").status, "drift");
    assert.equal(report.patches.find((p) => p.id === "app-menu-new-window").status, "drift");

    assert.throws(
      () =>
        patchDesktopAppDir({
          appDir: tmpDir,
          reportPath,
          enableDesktopAction: true,
          enableShortcut: true,
          strict: true,
        }),
      /Strict patch mode failed/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("applyWindowShortcutNewWindowPatch intercepts Ctrl+Alt+N before renderer and suppresses auto-repeat", () => {
  const res = applyWindowShortcutNewWindowPatch(MAIN_FIXTURE, {
    shortcutAccelerator: "CmdOrCtrl+Alt+N",
  });
  assert.equal(res.status, "applied");

  const runWindowShortcut = (platform) => {
    const handlers = {};
    const ignoreCalls = [];
    const openCalls = [];
    const mockWindow = {
      on: () => {},
      isDestroyed: () => false,
      webContents: {
        on: (name, fn) => {
          handlers[name] = fn;
        },
        id: 1,
        setIgnoreMenuShortcuts: (flag) => ignoreCalls.push(flag),
      },
    };
    const eff = (value) => ({ *[Symbol.iterator]() { return value; } });
    const ctx = {
      dual: (_n, f) => f,
      catchCauseUnary: () => {},
      withoutSplash: (x) => x,
      environment: { platform },
      desktopState: { quitting: eff(false) },
      DEFAULT_MAIN_WINDOW_SIZE: { width: 1100, height: 780 },
      electronWindow: {
        currentMainOrFirst: { pipe: () => eff(undefined) },
        focusedMainOrFirst: { pipe: () => eff(undefined) },
        create: () => eff(mockWindow),
        setMain: () => eff(undefined),
        clearMain: () => eff(undefined),
      },
      quitShortcutHandler: () => {},
      catchCause$2: () => (e) => e,
      logWindowWarning: () => eff(undefined),
      logWindowInfo: () => eff(undefined),
      clearDevelopmentLoadRetry: () => {},
      clearBoundsPersist: () => {},
      flatMap$1: () => (x) => x,
      requireWindow: (x) => x,
      openNewWindow: { pipe: () => "openNewWindowEffect" },
      runPromise: (e) => openCalls.push(e),
    };
    vm.runInNewContext(res.content, ctx);
    const dw = ctx.makeDesktopWindow();
    const it = dw.createMain();
    let step = it.next();
    while (!step.done) step = it.next(step.value);
    return { handler: handlers["before-input-event"], ignoreCalls, openCalls };
  };

  // Linux: Ctrl+Alt+N triggers openNewWindow and prevents default (blocking renderer chat.newWithoutProject)
  const linux = runWindowShortcut("linux");
  assert.equal(typeof linux.handler, "function");
  let prevented = false;
  linux.handler(
    { preventDefault: () => { prevented = true; } },
    { type: "keyDown", key: "n", code: "KeyN", control: true, meta: false, alt: true, shift: false, isAutoRepeat: false, isComposing: false },
  );
  assert.equal(prevented, true);
  assert.deepEqual(linux.ignoreCalls, [true]);
  assert.deepEqual(linux.openCalls, ["openNewWindowEffect"]);

  // Auto-repeat prevents default (still blocks renderer) without opening another window
  prevented = false;
  linux.handler(
    { preventDefault: () => { prevented = true; } },
    { type: "keyDown", key: "n", code: "KeyN", control: true, meta: false, alt: true, shift: false, isAutoRepeat: true, isComposing: false },
  );
  assert.equal(prevented, true);
  assert.equal(linux.openCalls.length, 1);

  // Unrelated shortcut Ctrl+N passes through to renderer
  prevented = false;
  linux.handler(
    { preventDefault: () => { prevented = true; } },
    { type: "keyDown", key: "n", code: "KeyN", control: true, meta: false, alt: false, shift: false, isAutoRepeat: false, isComposing: false },
  );
  assert.equal(prevented, false);
  assert.equal(linux.openCalls.length, 1);
  assert.equal(linux.ignoreCalls.at(-1), false);

  // macOS: Cmd+Option+N matches via code "KeyN" even when Option+N alters input.key
  const darwin = runWindowShortcut("darwin");
  prevented = false;
  darwin.handler(
    { preventDefault: () => { prevented = true; } },
    { type: "keyDown", key: "Dead", code: "KeyN", control: false, meta: true, alt: true, shift: false, isAutoRepeat: false, isComposing: false },
  );
  assert.equal(prevented, true);
  assert.equal(darwin.openCalls.length, 1);
});

test("0.1.12 localized File menu and remoteRequestHeaderOwner multi-window support", () => {
  const v12Fixture = `"use strict";
const some = (v) => ({ _tag: "Some", value: v });
const none$1 = () => ({ _tag: "None" });
const isNone = (o) => o._tag === "None";
const isSome = (o) => o._tag === "Some";
const fn = (_name) => (f) => f;
const gen = (f) => Object.assign(f, { pipe: () => f });
const flatMap$1 = (f) => (x) => x;
const withSpan$2 = () => (x) => x;
const asVoid = (x) => x;
const mainWindowMutex = { withPermits: () => (x) => x };
const DesktopWindow = { of: (x) => x };
const m = (x) => x;
const msg = (x) => x;

function stripDesktopOriginHeaders(policy, details) {
  if (details.webContentsId !== policy.mainWebContentsId) return void 0;
  return { ok: true };
}

function makeDesktopWindow() {
  let backendHasStarted = false;
  let mainClosedDuringStartup = false;
  let remoteRequestHeaderOwner = null;
  const pendingMainReveals = /* @__PURE__ */ new WeakMap();
  const currentMainWindow = electronWindow.currentMainOrFirst.pipe(flatMap$1(withoutSplash));
  const createWindow = fn("desktop.window.createWindow")(function* () {
    const initialBounds = { x: 100, y: 100, width: 1100, height: 780 };
    const persistedBounds = initialBounds;
    const restoredPersistedBounds = persistedBounds !== null && initialBounds === persistedBounds;
    if (persistedBounds !== null && initialBounds === DEFAULT_MAIN_WINDOW_SIZE) yield* logWindowWarning("saved main window bounds could not be restored; using defaults");
    if (yield* get$5(desktopState.quitting)) return none$1();
    const window = yield* electronWindow.create({
      ...initialBounds,
      minWidth: 400,
    });
    remoteRequestHeaderOwner = window;
    const detachRemoteRequestHeaders = installMainWindowRemoteRequestHeaderPolicy(window.webContents.session, {
      desktopOrigin: getDesktopOrigin(environment.isDevelopment),
      mainWebContentsId: window.webContents.id,
      isDevelopment: environment.isDevelopment
    });
    window.on("closed", () => {
      if (!backendHasStarted) mainClosedDuringStartup = true;
      clearDevelopmentLoadRetry();
      clearBoundsPersist();
      if (remoteRequestHeaderOwner === window) {
        remoteRequestHeaderOwner = null;
        detachRemoteRequestHeaders();
      }
      runPromise(electronWindow.clearMain(some(window)));
    });
    return some(window);
  });
  const createMain = gen(function* () {
    const window = yield* createWindow();
    if (isSome(window)) {
      mainClosedDuringStartup = false;
      yield* logWindowInfo("main window created");
    }
    return window;
  }).pipe(withSpan$2("desktop.window.createMain"));
  return DesktopWindow.of({
    createMain: createMain.pipe(flatMap$1(requireWindow)),
    zoomMain: fn("desktop.window.zoomMain")(function* (direction) {
      yield* annotateCurrentSpan({ direction });
      const window = yield* electronWindow.main;
      if (isNone(window) || window.value.isDestroyed()) return;
      yield* zoomWindow(window.value, direction);
    }),
    runMainContentsCommand: fn("desktop.window.runMainContentsCommand")(function* (command) {
      yield* annotateCurrentSpan({ command });
      const window = yield* electronWindow.main;
      if (isNone(window) || window.value.isDestroyed()) return;
      window.value.webContents.reload();
    }),
  });
}

function makeMenu(environment) {
  const settingsClick = () => {
    runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
  };
  const template = [];
  template.push({
    label: m(msg("File", { $context: "menu bar title" })),
    submenu: [
      ...environment.platform === "darwin" ? [] : [{
        label: m(msg("Settings...")),
        accelerator: "CmdOrCtrl+,",
        click: settingsClick
      }, { type: "separator" }],
      {
        label: m(msg("Close Developer Tools")),
        accelerator: "CmdOrCtrl+W",
        visible: false,
        click: () => {}
      },
      environment.platform === "darwin" ? {
        label: m(msg("Close Window")),
        click: (_item, window) => window?.close()
      } : {
        role: "quit",
        label: environment.platform === "win32" ? m(msg("Exit", { $context: "File menu item, quits the app" })) : m(msg("Quit"))
      }
    ]
  });
  return template;
}
`;

  const dwRes = applyDesktopWindowMultiPatch(v12Fixture);
  assert.equal(dwRes.status, "applied");
  const menuRes = applyAppMenuNewWindowPatch(dwRes.content, { shortcutAccelerator: "CmdOrCtrl+Alt+N" });
  assert.equal(menuRes.status, "applied");

  const ctx = {};
  vm.runInNewContext(menuRes.content, ctx);

  // stripDesktopOriginHeaders honors mainWebContentsIds Set across multiple windows
  const ids = new Set([10, 20]);
  assert.equal(ctx.stripDesktopOriginHeaders({ mainWebContentsId: 20, mainWebContentsIds: ids }, { webContentsId: 10 })?.ok, true);
  assert.equal(ctx.stripDesktopOriginHeaders({ mainWebContentsId: 20, mainWebContentsIds: ids }, { webContentsId: 20 })?.ok, true);
  assert.equal(ctx.stripDesktopOriginHeaders({ mainWebContentsId: 20, mainWebContentsIds: ids }, { webContentsId: 99 }), undefined);

  // Localized File menu preserves Quit and Close Window on Linux
  const tpl = ctx.makeMenu({ platform: "linux" });
  assert.equal(tpl[0].submenu[0].label, "New Window");
  assert.equal(tpl[0].submenu[0].accelerator, "CmdOrCtrl+Alt+N");
  assert.equal(tpl[0].submenu.at(-2).label, "Close Window");
  assert.equal(tpl[0].submenu.at(-1).role, "quit");
  assert.equal(tpl[0].submenu.at(-1).label, "Quit");
});

test("applyAppMenuNewWindowPatch supports 0.1.14 tagged-template msg labels", () => {
  const v14MenuFixture = `"use strict";
const gen = (f) => Object.assign(f, { pipe: () => f });
const m = (s) => s;
const msg = (first) => (typeof first === "string" ? first : Array.isArray(first) ? first[0] : (tpl) => tpl[0]);
const runMenuEffect = () => {};
const dispatchMenuAction = () => {};
const DesktopWindow = {};

function makeMenu(environment) {
  const settingsClick = () => {
    runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
  };
  const template = [];
  template.push({
    label: m(msg({ context: "menu bar title" })\`File\`),
    submenu: [
      ...environment.platform === "darwin" ? [] : [{
        label: m(msg("Settings...")),
        accelerator: "CmdOrCtrl+,",
        click: settingsClick
      }, { type: "separator" }],
      {
        label: m(msg("Close Developer Tools")),
        accelerator: "CmdOrCtrl+W",
        visible: false,
        click: () => {}
      },
      environment.platform === "darwin" ? {
        label: m(msg("Close Window")),
        click: (_item, window) => window?.close()
      } : {
        role: "quit",
        label: environment.platform === "win32" ? m(msg({ context: "File menu item, quits the app" })\`Exit\`) : m(msg("Quit"))
      }
    ]
  });
  return template;
}
`;

  const first = applyAppMenuNewWindowPatch(v14MenuFixture, { shortcutAccelerator: "CmdOrCtrl+Alt+N" });
  assert.equal(first.status, "applied");
  const second = applyAppMenuNewWindowPatch(first.content, { shortcutAccelerator: "CmdOrCtrl+Alt+N" });
  assert.equal(second.status, "already-applied");
  assert.equal(second.content, first.content);

  const ctx = {};
  vm.runInNewContext(first.content, ctx);

  const linuxTpl = ctx.makeMenu({ platform: "linux" });
  assert.equal(linuxTpl[0].submenu[0].label, "New Window");
  assert.equal(linuxTpl[0].submenu[0].accelerator, "CmdOrCtrl+Alt+N");
  assert.equal(linuxTpl[0].submenu.at(-2).label, "Close Window");
  assert.equal(linuxTpl[0].submenu.at(-1).role, "quit");
  assert.equal(linuxTpl[0].submenu.at(-1).label, "Quit");

  const winTpl = ctx.makeMenu({ platform: "win32" });
  assert.equal(winTpl[0].submenu.at(-1).label, "Exit");
});

test("applyDesktopWindowMultiPatch only calls closeThreadPopouts when last window closes and prefers Effect catchCause", () => {
  const multiWinFixture = `"use strict";
const some = (v) => ({ _tag: "Some", value: v });
const none$1 = () => ({ _tag: "None" });
const isNone = (o) => o._tag === "None";
const isSome = (o) => o._tag === "Some";
const fn = (_name) => (f) => f;
const gen = (f) => Object.assign(f, { pipe: () => f });
const flatMap$1 = (f) => (x) => x;
const withSpan$2 = () => (x) => x;
const asVoid = (x) => x;
const mainWindowMutex = { withPermits: () => (x) => x };
const DesktopWindow = { of: (x) => x };
const catchCause$1 = /*#__PURE__*/ dual(2, (self, f) => streamCatch(self, f));
const catchCause$3 = /*#__PURE__*/ dual(2, (self, f) => catchCauseUnary(self, f.length !== 1 ? (cause) => f(cause) : f));

function makeDesktopWindow() {
  let backendHasStarted = true;
  let mainClosedDuringStartup = false;
  const pendingMainReveals = /* @__PURE__ */ new WeakMap();
  const currentMainWindow = electronWindow.currentMainOrFirst.pipe(flatMap$1(withoutSplash));
  let flushMainWindowBounds = () => {};
  const createWindow = fn("desktop.window.createWindow")(function* () {
    const initialBounds = { x: 100, y: 100, width: 1100, height: 780 };
    const persistedBounds = initialBounds;
    const restoredPersistedBounds = persistedBounds !== null && initialBounds === persistedBounds;
    if (persistedBounds !== null && initialBounds === DEFAULT_MAIN_WINDOW_SIZE) yield* logWindowWarning("saved main window bounds could not be restored; using defaults");
    if (yield* get$4(desktopState.quitting)) return none$1();
    const window = yield* electronWindow.create({
      ...initialBounds,
      minWidth: 400,
    });
    window.webContents.on("before-input-event", (event, input) => {
      quitShortcutHandler(event, input);
    });
    window.on("closed", () => {
      closeThreadPopouts();
      if (!backendHasStarted) mainClosedDuringStartup = true;
      clearDevelopmentLoadRetry();
      clearBoundsPersist();
      runPromise(electronWindow.clearMain(some(window)));
    });
    return some(window);
  });
  const createMain = gen(function* () {
    const window = yield* createWindow();
    return window;
  }).pipe(withSpan$2("desktop.window.createMain"));
  return DesktopWindow.of({
    createMain: createMain.pipe(flatMap$1(requireWindow)),
    zoomMain: fn("desktop.window.zoomMain")(function* (direction) {
      yield* annotateCurrentSpan({ direction });
      const window = yield* electronWindow.main;
    }),
    runMainContentsCommand: fn("desktop.window.runMainContentsCommand")(function* (command) {
      yield* annotateCurrentSpan({ command });
      const window = yield* electronWindow.main;
    }),
  });
}
`;

  const dwRes = applyDesktopWindowMultiPatch(multiWinFixture);
  assert.equal(dwRes.status, "applied");
  const wsRes = applyWindowShortcutNewWindowPatch(dwRes.content, { shortcutAccelerator: "CmdOrCtrl+Alt+N" });
  assert.equal(wsRes.status, "applied");
  assert.match(wsRes.content, /catchCause\$3\(\(cause\) => logWindowWarning/);

  const windows = [];
  let popoutsClosedCount = 0;
  let nextId = 1;
  const eff = (value) => ({ *[Symbol.iterator]() { return value; } });
  const ctx = {
    dual: (_n, f) => f,
    streamCatch: () => {},
    catchCauseUnary: () => {},
    withoutSplash: (x) => x,
    environment: { platform: "linux" },
    desktopState: { quitting: eff(false) },
    DEFAULT_MAIN_WINDOW_SIZE: { width: 1100, height: 780 },
    electron: { screen: { getDisplayMatching: () => null } },
    electronWindow: {
      currentMainOrFirst: { pipe: () => eff(undefined) },
      focusedMainOrFirst: { pipe: () => eff(undefined) },
      create: () => {
        const listeners = {};
        const win = {
          id: nextId++,
          getBounds: () => ({ x: 100, y: 100, width: 1100, height: 780 }),
          isDestroyed: () => false,
          on: (ev, cb) => { listeners[ev] = cb; },
          emitClose: () => listeners.closed?.(),
          webContents: { id: nextId * 10, on: () => {}, setIgnoreMenuShortcuts: () => {} },
        };
        windows.push(win);
        return eff(win);
      },
      setMain: () => eff(undefined),
      clearMain: () => eff(undefined),
    },
    quitShortcutHandler: () => {},
    closeThreadPopouts: () => { popoutsClosedCount += 1; },
    clearDevelopmentLoadRetry: () => {},
    clearBoundsPersist: () => {},
    flushBoundsPersist: () => {},
    logWindowWarning: () => eff(undefined),
    logWindowInfo: () => eff(undefined),
    waitingForBackend: eff(false),
    revealMain: () => eff(undefined),
    flatMap$1: () => (x) => x,
    get$4: () => eff(false),
    requireWindow: (x) => x,
    runPromise: (e) => e,
  };
  vm.runInNewContext(wsRes.content, ctx);
  const dw = ctx.makeDesktopWindow();
  const runGen = (g) => {
    const it = g();
    let step = it.next();
    while (!step.done) step = it.next(step.value);
  };
  runGen(dw.createMain);
  runGen(dw.openNewWindow);
  assert.equal(windows.length, 2);

  // Closing the first of two windows must keep thread popouts open
  windows[0].emitClose();
  assert.equal(popoutsClosedCount, 0);

  // Closing the last window closes thread popouts
  windows[1].emitClose();
  assert.equal(popoutsClosedCount, 1);
});

test("0.1.17 handleSecondInstance preserves quitClosedWindows and promptChannelSwitch guards", () => {
  const v17ClerkFixture = `"use strict";
const some = (v) => ({ _tag: "Some", value: v });
const isSome = (o) => o._tag === "Some";
const gen = (f) => Object.assign(f, { pipe: (op) => op ? op(f) : f });
const DEV_SUPERVISED_LAUNCH_FLAG = "--supervised";
const catchCause$2 = /*#__PURE__*/ dual(2, (self, f) => catchCauseUnary(self, f));
const logWarning$5 = () => {};
// src/app/DesktopClerk.ts
function makeClerk({ quitClosed, switchPrompt, electronApp, electronWindow, path }) {
  const pendingSecondInstances = [];
  let handleSecondInstance = (argv, additionalData) => {
    pendingSecondInstances.push([argv, additionalData]);
  };
  const appSchemePrefix = "t3code://";
  const execPath = "/opt/t3code";
  let relaunchAfterQuit = false;
  handleSecondInstance = (argv, additionalData) => {
    if (argv?.includes(DEV_SUPERVISED_LAUNCH_FLAG)) return;
    if (getUnsafe$1(quitClosed)) {
      if (relaunchAfterQuit) return;
      relaunchAfterQuit = true;
      const incoming = decodeLaunchInstanceMetadata(additionalData);
      runPromise(electronApp.relaunch({
        execPath: isSome(incoming) && path.isAbsolute(incoming.value.execPath) ? incoming.value.execPath : execPath,
        args: argv?.slice(1) ?? []
      }));
      return;
    }
    if (argv?.some((value) => startProviderAuthHandoff(value) || resumeProviderAuth(value) || openAppLink(value))) return;
    if (!argv?.some((value) => value.toLowerCase().startsWith(appSchemePrefix)) && promptChannelSwitch(additionalData)) return;
    runPromise(gen(function* () {
      const mainWindow = yield* electronWindow.currentMainOrFirst;
      if (isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
    }).pipe(catchCause$2((cause) => logWarning$5("Could not prompt", cause))));
  };
  return handleSecondInstance;
}
// src/app/DesktopPrimaryPaste.ts
const afterClerk = true;
`;

  const first = applySecondInstancePatch(v17ClerkFixture);
  assert.equal(first.status, "applied");
  const second = applySecondInstancePatch(first.content);
  assert.equal(second.status, "already-applied");
  assert.equal(second.content, first.content);

  const runScenario = ({ quitClosed, switchPrompt }) => {
    const calls = [];
    const eff = (val) => ({ *[Symbol.iterator]() { return val; } });
    const ctx = {
      dual: (_n, f) => f,
      catchCauseUnary: () => {},
      getUnsafe$1: (x) => x,
      decodeLaunchInstanceMetadata: () => ({ _tag: "None" }),
      startProviderAuthHandoff: () => false,
      resumeProviderAuth: () => false,
      openAppLink: () => false,
      promptChannelSwitch: () => switchPrompt,
      DesktopWindow: { *[Symbol.iterator]() { return { openNewWindow: { *[Symbol.iterator]() { calls.push("openNewWindow"); } } }; } },
      runPromise: (g) => {
        if (typeof g === "function") {
          const it = g();
          let step = it.next();
          while (!step.done) step = it.next(step.value);
        } else {
          calls.push(g);
        }
      },
    };
    vm.runInNewContext(first.content, ctx);
    const handler = ctx.makeClerk({
      quitClosed,
      switchPrompt,
      electronApp: { relaunch: (opts) => ({ type: "relaunch", opts }) },
      electronWindow: {
        currentMainOrFirst: eff({ _tag: "Some", value: "win1" }),
        reveal: (w) => ({ *[Symbol.iterator]() { calls.push(["reveal", w]); } }),
      },
      path: { isAbsolute: () => true },
    });
    handler(["t3code", "--t3code-new-window"], { stage: "stable" });
    return calls;
  };

  // While shutting down closed windows, relaunch keeps --t3code-new-window instead of calling openNewWindow
  assert.deepEqual(
    JSON.parse(JSON.stringify(runScenario({ quitClosed: true, switchPrompt: false }))),
    [{ type: "relaunch", opts: { execPath: "/opt/t3code", args: ["--t3code-new-window"] } }],
  );
  // Channel-switch prompt still takes precedence
  assert.deepEqual(runScenario({ quitClosed: false, switchPrompt: true }), []);
  // Otherwise routes --t3code-new-window to openNewWindow
  assert.deepEqual(runScenario({ quitClosed: false, switchPrompt: false }), ["openNewWindow"]);
});

test("window-ipc-multi patches readMedia for unfocused windows and ignores unrelated payload schemas", () => {
  const fixture = `"use strict";
const some = (v) => ({ _tag: "Some", value: v });
const isNone = (o) => o._tag === "None";
const fn = (_n) => (f) => f;
const makeIpcMethod = (x) => x;
// src/ipc/methods/window.ts
function makeWindowIpc(electron, ElectronWindow) {
  const readMedia = makeIpcMethod({
    channel: READ_MEDIA_CHANNEL,
    payload: CustomFutureSchema,
    result: NullOr(DesktopMediaReadSchema),
    handler: fn("desktop.ipc.window.readMedia")(function* (url, event) {
      const window = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(window) || window.value.webContents.id !== event.sender.id || !/^https?:$/.test(URL.parse(url)?.protocol ?? "")) return null;
      const session = window.value.webContents.session;
      return session.fetch(url);
    }),
  });
  const pasteAsText = makeIpcMethod({
    channel: PASTE_AS_TEXT_CHANNEL,
    payload: BrandNewPayloadSchema,
    result: Void,
    handler: fn("desktop.ipc.window.pasteAsText")(function* (_input, event) {
      const window = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(window) || window.value.isDestroyed() || window.value.webContents.id !== event.sender.id) return;
    }),
  });
  const revealWindow = makeIpcMethod({
    channel: REVEAL_WINDOW_CHANNEL,
    payload: Undefined,
    result: Void,
    handler: fn("desktop.ipc.window.revealWindow")(function* (_input, event) {
      const electronWindow = yield* ElectronWindow;
      const window = yield* electronWindow.main;
      if (event === void 0 || isNone(window) || window.value.webContents.id !== event.sender.id) return;
      yield* electronWindow.reveal(window.value);
    }),
  });
  const syncHtmlFullscreen = makeIpcMethod({
    channel: SYNC_HTML_FULLSCREEN_CHANNEL,
    payload: Boolean$99,
    result: Void,
    handler: fn("desktop.ipc.window.syncHtmlFullscreen")(function* (fullscreen, event) {
      const main = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(main) || main.value.isDestroyed() || main.value.webContents.id !== event.sender.id) return;
      const window = main.value;
    }),
  });
  return { readMedia, pasteAsText, revealWindow, syncHtmlFullscreen };
}
// src/ipc/methods/snapShot.ts
`;

  const res = applyWindowIpcMultiPatch(fixture);
  assert.equal(res.status, "applied");
  assert.equal(applyWindowIpcMultiPatch(res.content).status, "already-applied");

  const winA = { id: "A", isDestroyed: () => false, webContents: { id: 10, session: { fetch: (u) => `fetched:${u}` } } };
  const winB = { id: "B", isDestroyed: () => false, webContents: { id: 20, session: { fetch: () => "wrong" } } };
  const ctx = {
    URL,
    READ_MEDIA_CHANNEL: "read",
    PASTE_AS_TEXT_CHANNEL: "paste",
    REVEAL_WINDOW_CHANNEL: "reveal",
    SYNC_HTML_FULLSCREEN_CHANNEL: "fs",
    CustomFutureSchema: {},
    BrandNewPayloadSchema: {},
    DesktopMediaReadSchema: {},
    NullOr: (x) => x,
    Undefined: {},
    Void: {},
    Boolean$99: {},
  };
  vm.runInNewContext(res.content, ctx);

  const ipc = ctx.makeWindowIpc(
    { BrowserWindow: { fromWebContents: (sender) => sender.owner } },
    { *[Symbol.iterator]() { return { main: { *[Symbol.iterator]() { return { _tag: "Some", value: winB }; } } }; } },
  );
  const runGen = (genObj) => {
    let step = genObj.next();
    while (!step.done) step = genObj.next(step.value);
    return step.value;
  };

  // Unfocused window A can call readMedia even while main points to window B
  assert.equal(runGen(ipc.readMedia.handler("https://example.com/a.png", { sender: { id: 10, owner: winA } })), "fetched:https://example.com/a.png");
  // Mismatched sender (e.g. webview guest) is rejected
  assert.equal(runGen(ipc.readMedia.handler("https://example.com/a.png", { sender: { id: 99, owner: winA } })), null);
  // Non-http protocol check is preserved
  assert.equal(runGen(ipc.readMedia.handler("file:///etc/passwd", { sender: { id: 10, owner: winA } })), null);

  // Drifted readMedia guard produces drift instead of silently skipping
  const driftedReadMedia = fixture.replace(
    "window.value.webContents.id !== event.sender.id",
    "window.value.id !== event.sender.frameId",
  );
  assert.equal(applyWindowIpcMultiPatch(driftedReadMedia).status, "drift");
});

test("descriptors report drift instead of guessing Effect symbols and tolerate menu churn", () => {
  const noSymbolsClerk = `
// src/app/DesktopClerk.ts
handleSecondInstance = (argv, extra) => {
  runPromise(gen(function* () {
    const mainWindow = yield* electronWindow.currentMainOrFirst;
    if (isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
  }));
};
`;
  const clerkRes = applySecondInstancePatch(noSymbolsClerk);
  assert.equal(clerkRes.status, "drift");
  assert.match(clerkRes.reason, /Effect helper symbols/);

  const noCatchCauseShortcut = `
// src/window/DesktopWindow.ts
window.webContents.on("before-input-event", (event, input) => {
  quitShortcutHandler(event, input);
});
`;
  const wsRes = applyWindowShortcutNewWindowPatch(noCatchCauseShortcut);
  assert.equal(wsRes.status, "drift");
  assert.match(wsRes.reason, /catchCause/);

  const extraItemsMenu = `
// src/window/DesktopApplicationMenu.ts
function makeMenu(environment) {
  const settingsClick = () => {
    runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
  };
  const template = [];
  template.push({
    label: m(msg({ context: "menu bar title" })\`File\`),
    submenu: [
      { label: "Brand New Upstream Item", click: () => {} },
      { label: "Filler", note: "${"x".repeat(600)}", click: () => {} },
      environment.platform === "darwin" ? {
        label: m(msg("Close Window")),
        click: (_item, window) => window?.close()
      } : {
        role: "quit",
        label: m(msg("Quit"))
      }
    ]
  });
  return template;
}
`;
  const menuRes = applyAppMenuNewWindowPatch(extraItemsMenu);
  assert.equal(menuRes.status, "applied");
  assert.match(menuRes.content, /label:\s*"New Window"/);
  assert.match(menuRes.content, /Brand New Upstream Item/);
});

test("js-match helpers handle nested delimiters, templates, regexes, slices, and span edits", () => {
  const sample = `const a = { msg: "}", tpl: \`\${ { k: "}" } }\`, re: /\\}/g, /* } */ ok: 1 };`;
  const open = sample.indexOf("{");
  assert.equal(findMatchingDelimiter(sample, open, "{", "}"), sample.lastIndexOf("}"));

  const bundled = `// src/a.ts\nconst x = 1;\n// src/b.ts\nconst y = 2;\n`;
  const modA = sliceModule(bundled, "src/a.ts");
  assert.equal(modA.found, true);
  assert.equal(modA.text, "// src/a.ts\nconst x = 1;\n");
  const missing = sliceModule(bundled, "src/missing.ts");
  assert.equal(missing.found, false);
  assert.equal(missing.text, bundled);

  const arr = `[a, { b: 1, c: [2, 3] }, cond ? { x: "a,b" } : { y: 4 }]`;
  const elems = splitTopLevelArrayElements(arr, 0, arr.length - 1);
  assert.equal(elems.length, 3);
  const ternary = splitTopLevelTernary(elems[2].text);
  assert.deepEqual(ternary, {
    condition: "cond",
    consequent: `{ x: "a,b" }`,
    alternate: `{ y: 4 }`,
  });
  assert.equal(splitTopLevelTernary(`a?.b ?? c`), null);

  assert.equal(
    applySpanEdits("abcdef", [
      { start: 4, end: 5, replacement: "E!" },
      { start: 1, end: 2, replacement: "BB" },
    ]),
    "aBBcdE!f",
  );
  assert.throws(
    () =>
      applySpanEdits("abcdef", [
        { start: 1, end: 4, replacement: "x" },
        { start: 3, end: 5, replacement: "y" },
      ]),
    /Overlapping/,
  );
});
