import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  computeAsarIntegrity,
  encodeAsarHeader,
  listAsarEntries,
  readAsarFile,
  readAsarHeader,
  rewriteAsar,
} from "../scripts/asar-utils.mjs";
import { patchDesktopAsar } from "../scripts/patch-bundle.mjs";
import { verifyAppImageRuntime } from "../scripts/verify-patch-report.mjs";

const SYNTHETIC_MAIN_JS = `"use strict";
const catchCause$1 = /*#__PURE__*/ dual(2, (self, f) => fromTransform$1(self, f));
const catchCause$3 = /*#__PURE__*/ dual(2, (self, f) => catchCauseUnary(self, f.length !== 1 ? (cause) => f(cause) : f));
const logWarning$5 = () => {};
function makeElectronWindow(electron, auxiliaryWindows, mainWindowRef) {
  return ElectronWindow.of({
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
    if (!wc || wc.isDestroyed() || wc.getType() !== "webview" || isSome(mainWindow) && wc.hostWebContents !== mainWindow.value.webContents) return "not-found";
  });
  function pickElement(tabId) {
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
}
function makeWindowIpc() {
  const pasteAsText = makeIpcMethod({
    channel: PASTE_AS_TEXT_CHANNEL,
    payload: UndefinedOr(String$2),
    result: Void,
    handler: fn("desktop.ipc.window.pasteAsText")(function* (_input, event) {
      const window = yield* (yield* ElectronWindow).main;
      if (event === void 0 || isNone(window) || window.value.isDestroyed() || window.value.webContents.id !== event.sender.id) return;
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
}
function makeDesktopWindow() {
  const pendingMainReveals = /* @__PURE__ */ new WeakMap();
  const currentMainWindow = electronWindow.currentMainOrFirst.pipe(flatMap$1(withoutSplash));
  const createWindow = fn("desktop.window.createWindow")(function* () {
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
function makeClerk() {
  const handleSecondInstance = (argv) => {
    if (argv?.some((value) => startProviderAuthHandoff(value))) return;
    runPromise(gen(function* () {
      const mainWindow = yield* electronWindow.currentMainOrFirst;
      if (isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
    }));
  };
}
function makeMenu(environment) {
  const settingsClick = () => {
    runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
  };
  template.push({
    label: m(msg({ context: "menu bar title" })\`File\`),
    submenu: [
      ...environment.platform === "darwin" ? [] : [{
        label: m(msg("Settings...")),
        accelerator: "CmdOrCtrl+,",
        click: settingsClick
      }, { type: "separator" }],
      environment.platform === "darwin" ? {
        label: m(msg("Close Window")),
        click: (_item, window) => window?.close()
      } : {
        role: "quit",
        label: m(msg("Quit"))
      }
    ]
  });
}
`;

function buildSyntheticAsar(outputPath, filesSpec) {
  const header = { files: {} };
  const payloadChunks = [];
  let offset = 0;

  function insertNode(relPath, spec) {
    const parts = relPath.split("/");
    let dir = header;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!dir.files[part]) {
        dir.files[part] = { files: {} };
      }
      if (spec.dirUnpacked && i === parts.length - 2) {
        dir.files[part].unpacked = true;
      }
      dir = dir.files[part];
    }
    const name = parts[parts.length - 1];
    if (spec.link !== undefined) {
      dir.files[name] = { link: spec.link };
      return;
    }
    if (spec.unpacked) {
      dir.files[name] = { size: spec.size ?? 0, unpacked: true };
      return;
    }

    const buf = Buffer.isBuffer(spec.content) ? spec.content : Buffer.from(spec.content ?? "", "utf8");
    const entry = {
      size: buf.length,
      offset: String(offset),
    };
    if (spec.executable) {
      entry.executable = true;
    }
    if (spec.integrity !== false) {
      entry.integrity = computeAsarIntegrity(buf, spec.blockSize);
    }
    dir.files[name] = entry;
    payloadChunks.push(buf);
    offset += buf.length;
  }

  for (const [relPath, spec] of filesSpec) {
    insertNode(relPath, spec);
  }

  const headerBuf = encodeAsarHeader(header);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, Buffer.concat([headerBuf, ...payloadChunks]));
}

test("encodeAsarHeader aligns Pickle header correctly across all strLen % 4 remainders", () => {
  for (let extra = 0; extra < 4; extra += 1) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asar-hdr-"));
    try {
      const header = {
        files: {
          [`f${"a".repeat(extra)}.txt`]: { size: 2, offset: "0" },
        },
      };
      const jsonLen = Buffer.byteLength(JSON.stringify(header), "utf8");
      const encoded = encodeAsarHeader(header);
      const paddedLen = (jsonLen + 3) & ~3;

      assert.equal(encoded.readUInt32LE(0), 4);
      assert.equal(encoded.readUInt32LE(4), 8 + paddedLen);
      assert.equal(encoded.readUInt32LE(8), 4 + paddedLen);
      assert.equal(encoded.readUInt32LE(12), jsonLen);
      assert.equal(encoded.length, 16 + paddedLen);
      for (let i = 16 + jsonLen; i < encoded.length; i += 1) {
        assert.equal(encoded[i], 0);
      }

      const asarPath = path.join(tmpDir, "test.asar");
      fs.writeFileSync(asarPath, Buffer.concat([encoded, Buffer.from("hi")]));
      const parsed = readAsarHeader(asarPath);
      assert.deepEqual(parsed.header, header);
      assert.equal(parsed.dataOffset, encoded.length);
      assert.equal(readAsarFile(asarPath, `f${"a".repeat(extra)}.txt`, parsed).toString("utf8"), "hi");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test("rewriteAsar preserves unpacked, executable, symlink, zero-byte, and multi-block integrity entries", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asar-rewrite-"));
  try {
    const inputAsar = path.join(tmpDir, "in.asar");
    const outputAsar = path.join(tmpDir, "out.asar");

    const beforeBytes = Buffer.from("before-payload-unchanged");
    const targetBytes = Buffer.from("original-target-content");
    const afterBytes = Buffer.from("after-payload-unchanged");
    const emptyBytes = Buffer.alloc(0);

    buildSyntheticAsar(inputAsar, [
      ["a-before.bin", { content: beforeBytes, executable: true }],
      ["b-empty.txt", { content: emptyBytes }],
      ["dir/target.js", { content: targetBytes, blockSize: 16 }],
      ["z-after.bin", { content: afterBytes }],
      ["node_modules/native/addon.node", { unpacked: true, dirUnpacked: true, size: 123 }],
      ["bin/tool-link", { link: "../a-before.bin" }],
    ]);

    const replacement = Buffer.from("0123456789abcdef0123456789abcdef-extra-bytes");
    rewriteAsar(inputAsar, outputAsar, new Map([["dir/target.js", replacement]]));

    const parsed = readAsarHeader(outputAsar);
    const entries = listAsarEntries(parsed.header);
    assert.deepEqual(
      entries.unpacked.map((e) => ({ path: e.path, isDirectory: e.isDirectory })),
      [
        { path: "node_modules/native", isDirectory: true },
        { path: "node_modules/native/addon.node", isDirectory: false },
      ],
    );
    assert.deepEqual(
      entries.links.map((e) => ({ path: e.path, link: e.entry.link })),
      [{ path: "bin/tool-link", link: "../a-before.bin" }],
    );

    const beforeEntry = entries.packed.find((e) => e.path === "a-before.bin").entry;
    assert.equal(beforeEntry.executable, true);

    assert.deepEqual(readAsarFile(outputAsar, "a-before.bin", parsed), beforeBytes);
    assert.deepEqual(readAsarFile(outputAsar, "b-empty.txt", parsed), emptyBytes);
    assert.deepEqual(readAsarFile(outputAsar, "dir/target.js", parsed), replacement);
    assert.deepEqual(readAsarFile(outputAsar, "z-after.bin", parsed), afterBytes);

    const targetEntry = entries.packed.find((e) => e.path === "dir/target.js").entry;
    assert.equal(targetEntry.size, replacement.length);
    assert.deepEqual(targetEntry.integrity, computeAsarIntegrity(replacement, 16));
    assert.equal(targetEntry.integrity.blocks.length, 3);

    // In-place rewrite works safely as well
    const secondReplacement = Buffer.from("short");
    rewriteAsar(outputAsar, outputAsar, new Map([["dir/target.js", secondReplacement]]));
    assert.deepEqual(readAsarFile(outputAsar, "dir/target.js"), secondReplacement);
    assert.deepEqual(readAsarFile(outputAsar, "a-before.bin"), beforeBytes);
    assert.deepEqual(readAsarFile(outputAsar, "z-after.bin"), afterBytes);

    assert.throws(
      () => rewriteAsar(inputAsar, outputAsar, new Map([["node_modules/native/addon.node", Buffer.from("x")]])),
      /not a packed file/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("patchDesktopAsar patches cleanly, preserves unpacked entries, is idempotent, and enforces strict mode", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asar-patch-"));
  try {
    const origAsar = path.join(tmpDir, "orig.asar");
    const patchedAsar = path.join(tmpDir, "patched.asar");
    const reportPath = path.join(tmpDir, "patch-report.json");

    buildSyntheticAsar(origAsar, [
      ["package.json", { content: JSON.stringify({ name: "t3code", version: "0.1.16", main: "apps/desktop/dist-electron/boot.cjs" }) }],
      ["apps/desktop/dist-electron/boot.cjs", { content: 'require("./main.cjs");\n' }],
      ["apps/desktop/dist-electron/main.cjs", { content: SYNTHETIC_MAIN_JS, blockSize: 1024 }],
      ["node_modules/native/addon.node", { unpacked: true, dirUnpacked: true, size: 64 }],
    ]);

    const report = patchDesktopAsar({
      asarPath: origAsar,
      asarOut: patchedAsar,
      reportPath,
      enableDesktopAction: true,
      enableShortcut: true,
      strict: true,
    });
    assert.equal(report.appVersion, "0.1.16");
    assert.equal(report.patches.length, 7);
    assert.ok(report.patches.every((p) => p.status === "applied"));

    const origHeader = readAsarHeader(origAsar).header;
    const patchedParsed = readAsarHeader(patchedAsar);
    assert.deepEqual(
      listAsarEntries(patchedParsed.header).unpacked.map((u) => u.path),
      listAsarEntries(origHeader).unpacked.map((u) => u.path),
    );
    const patchedMain = readAsarFile(patchedAsar, "apps/desktop/dist-electron/main.cjs", patchedParsed);
    assert.match(patchedMain.toString("utf8"), /t3code-new-window:window-shortcut/);
    assert.match(patchedMain.toString("utf8"), /catchCause\$3/);

    // Idempotent re-application
    const secondOut = path.join(tmpDir, "patched-2.asar");
    const secondReport = patchDesktopAsar({
      asarPath: patchedAsar,
      asarOut: secondOut,
      enableDesktopAction: true,
      enableShortcut: true,
      strict: true,
    });
    assert.ok(secondReport.patches.every((p) => p.status === "already-applied"));

    // Drift handling
    const driftedAsar = path.join(tmpDir, "drifted.asar");
    const driftedOut = path.join(tmpDir, "drifted-out.asar");
    buildSyntheticAsar(driftedAsar, [
      ["package.json", { content: JSON.stringify({ version: "0.1.99" }) }],
      ["apps/desktop/dist-electron/main.cjs", { content: "// drifted upstream\n" }],
    ]);
    const driftReport = patchDesktopAsar({
      asarPath: driftedAsar,
      asarOut: driftedOut,
      enableDesktopAction: true,
      enableShortcut: true,
      strict: false,
    });
    assert.equal(driftReport.appVersion, "0.1.99");
    assert.ok(driftReport.patches.every((p) => p.status === "drift"));
    assert.ok(fs.existsSync(driftedOut));

    assert.throws(
      () =>
        patchDesktopAsar({
          asarPath: driftedAsar,
          asarOut: driftedOut,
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

test("verifyAppImageRuntime catches symlink escapes and dropped unpacked entries", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "appimage-verify-"));
  try {
    const origDir = path.join(tmpDir, "extracted");
    const patchedDir = path.join(tmpDir, "patched");
    fs.mkdirSync(path.join(origDir, "resources", "app.asar.unpacked", "node_modules", "native"), { recursive: true });
    fs.mkdirSync(path.join(patchedDir, "resources", "app.asar.unpacked", "node_modules", "native"), { recursive: true });

    fs.writeFileSync(path.join(origDir, "AppRun"), '#!/usr/bin/env bash\nBIN="$APPDIR/t3code"\n');
    fs.writeFileSync(path.join(origDir, "t3code"), "binary");
    fs.writeFileSync(path.join(origDir, "resources", "app.asar.unpacked", "node_modules", "native", "addon.node"), "so");
    fs.writeFileSync(path.join(patchedDir, "resources", "app.asar.unpacked", "node_modules", "native", "addon.node"), "so");

    const origAsar = path.join(origDir, "resources", "app.asar");
    const patchedAsar = path.join(patchedDir, "resources", "app.asar");
    buildSyntheticAsar(origAsar, [
      ["package.json", { content: JSON.stringify({ version: "0.1.16", main: "apps/desktop/dist-electron/boot.cjs" }) }],
      ["apps/desktop/dist-electron/main.cjs", { content: SYNTHETIC_MAIN_JS }],
      ["node_modules/native/addon.node", { unpacked: true, dirUnpacked: true, size: 2 }],
    ]);
    patchDesktopAsar({
      asarPath: origAsar,
      asarOut: patchedAsar,
      enableDesktopAction: true,
      enableShortcut: true,
      strict: true,
    });

    // Regression 1: symlinked t3code binary escaping to extracted dir must fail
    fs.copyFileSync(path.join(origDir, "AppRun"), path.join(patchedDir, "AppRun"));
    fs.symlinkSync(path.join(origDir, "t3code"), path.join(patchedDir, "t3code"));
    assert.throws(
      () => verifyAppImageRuntime(patchedDir, { originalAsarPath: origAsar }),
      /resolves outside/,
    );

    // Regression 2: symlinked AppRun escaping outside must fail
    fs.rmSync(path.join(patchedDir, "t3code"));
    fs.copyFileSync(path.join(origDir, "t3code"), path.join(patchedDir, "t3code"));
    fs.rmSync(path.join(patchedDir, "AppRun"));
    fs.symlinkSync(path.join(origDir, "AppRun"), path.join(patchedDir, "AppRun"));
    assert.throws(
      () => verifyAppImageRuntime(patchedDir, { originalAsarPath: origAsar }),
      /resolves outside/,
    );

    // Fix AppRun copy -> valid layout passes
    fs.rmSync(path.join(patchedDir, "AppRun"));
    fs.copyFileSync(path.join(origDir, "AppRun"), path.join(patchedDir, "AppRun"));
    verifyAppImageRuntime(patchedDir, { originalAsarPath: origAsar });

    // Regression 3: ASAR missing unpacked entries present in originalAsar must fail
    const badAsar = path.join(tmpDir, "bad-no-unpack.asar");
    buildSyntheticAsar(badAsar, [
      ["package.json", { content: JSON.stringify({ version: "0.1.16", main: "apps/desktop/dist-electron/boot.cjs" }) }],
      ["apps/desktop/dist-electron/main.cjs", { content: "/* t3code-new-window:window-shortcut */\n" }],
      ["node_modules/native/addon.node", { content: "packed-instead" }],
    ]);
    fs.copyFileSync(badAsar, patchedAsar);
    assert.throws(
      () => verifyAppImageRuntime(patchedDir, { originalAsarPath: origAsar }),
      /dropped unpacked entry/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
