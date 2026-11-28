export const NEW_WINDOW_ARGS = ["--new-window", "--t3code-new-window"];
export const DEFAULT_SHORTCUT_ACCELERATOR = "CmdOrCtrl+Alt+N";

function findUniqueMatch(source, pattern) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const matches = [...source.matchAll(re)];
  return matches.length === 1 ? matches[0] : null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function applyElectronWindowMultiPatch(source) {
  const marker = "/* t3code-new-window:electron-window-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const match = findUniqueMatch(
    source,
    /clearMain:\s*fn\("ElectronWindow\.clearMain"\)\(function\(([A-Za-z_$][\w$]*)\)\s*\{\s*return\s+update\$2\(\s*mainWindowRef\s*,\s*\(([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*if\s*\(\s*isNone\(\2\)\s*\)\s*return\s+\2;\s*if\s*\(\s*isSome\(\1\)\s*&&\s*\2\.value\s*!==\s*\1\.value\s*\)\s*return\s+\2;\s*(return\s+none\$1\(\)\s*;)\s*\}\s*\);\s*\}\)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate ElectronWindow.clearMain in dist-electron/main.cjs",
      content: source,
    };
  }

  const [fullMatch, , currentVar, returnNoneStmt] = match;
  const replacement =
    `${marker}` +
    `const __t3NextMain = electron.BrowserWindow.getAllWindows().find((candidate) => candidate !== ${currentVar}.value && !candidate.isDestroyed() && !auxiliaryWindows.has(candidate)); ` +
    `return __t3NextMain ? some(__t3NextMain) : none$1();`;

  const updatedMatch = fullMatch.replace(returnNoneStmt, replacement);
  const updated =
    source.slice(0, match.index) + updatedMatch + source.slice(match.index + fullMatch.length);
  return { status: "applied", content: updated };
}

export function applyPreviewManagerMultiPatch(source) {
  const marker = "/* t3code-new-window:preview-manager-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const refMatch = findUniqueMatch(
    source,
    /(const annotationThemeRef = yield\* make\$88\(DEFAULT_ANNOTATION_THEME\);\s*const annotationSendEnabled = [^;]+;\s*const mainWindowRef = yield\* make\$88\(none\$1\(\)\);)/g,
  );
  const throttleMatch = findUniqueMatch(
    source,
    /(const setFrameCaptureBackgroundThrottling = fnUntraced\(function\* \(enabled\) \{\s*const mainWindow = yield\* get\$4\(mainWindowRef\);\s*if \(isNone\(mainWindow\)\) return;\s*yield\* setWindowBackgroundThrottling\(mainWindow\.value, enabled\);\s*\}\);)/g,
  );
  const setMainMatch = findUniqueMatch(
    source,
    /(yield\* set\$2\(mainWindowRef, some\(window\)\);\s*currentMainWindow = window;\s*frameCaptureWindowOpen = true;\s*window\.once\("closed", \(\) => \{\s*if \(currentMainWindow !== window\) return;\s*currentMainWindow = void 0;\s*frameCaptureWindowOpen = false;\s*mainWindowCleanupFiber = runFork\(all\$1\(\[closeAllPictureInPicture\(\), stopAllRecordings\(\)\], \{\s*concurrency: "unbounded",\s*discard: true\s*\}\)\.pipe\(ignore\$1\)\);\s*\}\);)/g,
  );
  const registerMatch = findUniqueMatch(
    source,
    /(const registerWebviewUnlocked = fn\("PreviewManager\.registerWebviewUnlocked"\)\([\s\S]{0,600}?const wc = electron\.webContents\.fromId\(webContentsId\);\s*const mainWindow = yield\* get\$4\(mainWindowRef\);\s*)(if \(!wc \|\| wc\.isDestroyed\(\) \|\| wc\.getType\(\) !== "webview" \|\| isSome\(mainWindow\) && wc\.hostWebContents !== mainWindow\.value\.webContents\))/g,
  );
  const voiceMatch = findUniqueMatch(
    source,
    /(const onVoiceEvent = \(_event, value\) => \{[\s\S]{0,400}?runFork\(gen\(function\* \(\) \{\s*)(const window = yield\* get\$4\(mainWindowRef\);\s*if \(isNone\(window\) \|\| window\.value\.isDestroyed\(\)\) return;\s*yield\* attempt\(\{\s*operation: "annotationVoice\.forward",\s*tabId\s*\}, \(\) => window\.value\.webContents\.send\(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded\.value\)\)\.pipe\(ignore\$1\);)/g,
  );

  if (!refMatch || !throttleMatch || !setMainMatch || !registerMatch || !voiceMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate PreviewManager single-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  let updated = source;
  updated = updated.replace(
    refMatch[1],
    `${refMatch[1]}\n\t${marker}\n\tconst mainWindows = /* @__PURE__ */ new Set();`,
  );
  updated = updated.replace(
    throttleMatch[1],
    `const setFrameCaptureBackgroundThrottling = fnUntraced(function* (enabled) {\n` +
      `\t\tfor (const win of mainWindows) {\n` +
      `\t\t\tif (!win.isDestroyed()) yield* setWindowBackgroundThrottling(win, enabled);\n` +
      `\t\t}\n` +
      `\t\tif (mainWindows.size === 0) {\n` +
      `\t\t\tconst mainWindow = yield* get$4(mainWindowRef);\n` +
      `\t\t\tif (isSome(mainWindow)) yield* setWindowBackgroundThrottling(mainWindow.value, enabled);\n` +
      `\t\t}\n` +
      `\t});`,
  );
  updated = updated.replace(
    setMainMatch[1],
    `mainWindows.add(window);\n` +
      `\t\t\tyield* set$2(mainWindowRef, some(window));\n` +
      `\t\t\tcurrentMainWindow = window;\n` +
      `\t\t\tframeCaptureWindowOpen = true;\n` +
      `\t\t\twindow.once("closed", () => {\n` +
      `\t\t\t\tmainWindows.delete(window);\n` +
      `\t\t\t\tfor (const candidate of [...mainWindows]) if (candidate.isDestroyed()) mainWindows.delete(candidate);\n` +
      `\t\t\t\tif (mainWindows.size > 0) {\n` +
      `\t\t\t\t\tif (currentMainWindow === window) {\n` +
      `\t\t\t\t\t\tconst nextWindow = mainWindows.values().next().value;\n` +
      `\t\t\t\t\t\tcurrentMainWindow = nextWindow;\n` +
      `\t\t\t\t\t\trunFork(set$2(mainWindowRef, some(nextWindow)));\n` +
      `\t\t\t\t\t}\n` +
      `\t\t\t\t\treturn;\n` +
      `\t\t\t\t}\n` +
      `\t\t\t\tcurrentMainWindow = void 0;\n` +
      `\t\t\t\tframeCaptureWindowOpen = false;\n` +
      `\t\t\t\trunFork(set$2(mainWindowRef, none$1()));\n` +
      `\t\t\t\tmainWindowCleanupFiber = runFork(all$1([closeAllPictureInPicture(), stopAllRecordings()], {\n` +
      `\t\t\t\t\tconcurrency: "unbounded",\n` +
      `\t\t\t\t\tdiscard: true\n` +
      `\t\t\t\t}).pipe(ignore$1));\n` +
      `\t\t\t});`,
  );
  updated = updated.replace(
    registerMatch[2],
    `const __t3HasHostWindow = mainWindows.size > 0 ? [...mainWindows].some((candidate) => !candidate.isDestroyed() && candidate.webContents === wc?.hostWebContents) : isNone(mainWindow) || wc?.hostWebContents === mainWindow.value.webContents;\n` +
      `\t\tif (!wc || wc.isDestroyed() || wc.getType() !== "webview" || !__t3HasHostWindow)`,
  );
  updated = updated.replace(
    voiceMatch[2],
    `const __t3HostWindow = wc.hostWebContents ? electron.BrowserWindow.fromWebContents(wc.hostWebContents) : null;\n` +
      `\t\t\t\t\tconst window = __t3HostWindow && !__t3HostWindow.isDestroyed() ? some(__t3HostWindow) : yield* get$4(mainWindowRef);\n` +
      `\t\t\t\t\tif (isNone(window) || window.value.isDestroyed()) return;\n` +
      `\t\t\t\t\tyield* attempt({\n` +
      `\t\t\t\t\t\toperation: "annotationVoice.forward",\n` +
      `\t\t\t\t\t\ttabId\n` +
      `\t\t\t\t\t}, () => window.value.webContents.send(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded.value)).pipe(ignore$1);`,
  );

  if (updated === source) {
    return {
      status: "drift",
      reason: "PreviewManager multi-window replacement produced no changes",
      content: source,
    };
  }
  return { status: "applied", content: updated };
}

export function applyWindowIpcMultiPatch(source) {
  const marker = "/* t3code-new-window:window-ipc-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const pasteMatch = findUniqueMatch(
    source,
    /(const pasteAsText = makeIpcMethod\(\{\s*channel: PASTE_AS_TEXT_CHANNEL,\s*payload: Undefined,\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.pasteAsText"\)\(function\* \(_input, event\) \{\s*)(const window = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| window\.value\.isDestroyed\(\) \|\| window\.value\.webContents\.id !== event\.sender\.id\) return;\s*const focused = electron\.webContents\.getFocusedWebContents\(\);\s*if \(focused && !focused\.isDestroyed\(\) && electron\.BrowserWindow\.fromWebContents\(focused\) === window\.value\) focused\.paste\(\);)/g,
  );
  const revealMatch = findUniqueMatch(
    source,
    /(const revealWindow = makeIpcMethod\(\{\s*channel: REVEAL_WINDOW_CHANNEL,\s*payload: Undefined,\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.revealWindow"\)\(function\* \(_input, event\) \{\s*const electronWindow = yield\* ElectronWindow;\s*)(const window = yield\* electronWindow\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| window\.value\.webContents\.id !== event\.sender\.id\) return;\s*yield\* electronWindow\.reveal\(window\.value\);)/g,
  );
  const fsMatch = findUniqueMatch(
    source,
    /(const syncHtmlFullscreen = makeIpcMethod\(\{\s*channel: SYNC_HTML_FULLSCREEN_CHANNEL,\s*payload: Boolean\$2,\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.syncHtmlFullscreen"\)\(function\* \(fullscreen, event\) \{\s*)(const main = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(main\) \|\| main\.value\.isDestroyed\(\) \|\| main\.value\.webContents\.id !== event\.sender\.id\) return;\s*const window = main\.value;)/g,
  );

  if (!pasteMatch || !revealMatch || !fsMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window IPC handlers (pasteAsText/revealWindow/syncHtmlFullscreen) in dist-electron/main.cjs",
      content: source,
    };
  }

  let updated = source;
  updated = updated.replace(
    pasteMatch[2],
    `${marker}\n` +
      `\t\tconst window = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
      `\t\tif (!window || window.isDestroyed() || window.webContents.id !== event.sender.id) return;\n` +
      `\t\tconst focused = electron.webContents.getFocusedWebContents();\n` +
      `\t\tif (focused && !focused.isDestroyed() && electron.BrowserWindow.fromWebContents(focused) === window) focused.paste();`,
  );
  updated = updated.replace(
    revealMatch[2],
    `const window = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
      `\t\tif (!window || window.isDestroyed() || window.webContents.id !== event.sender.id) return;\n` +
      `\t\tyield* electronWindow.reveal(window);`,
  );
  updated = updated.replace(
    fsMatch[2],
    `const window = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
      `\t\tif (!window || window.isDestroyed() || window.webContents.id !== event.sender.id) return;`,
  );

  return { status: "applied", content: updated };
}

export function applyDesktopWindowMultiPatch(source) {
  const marker = "/* t3code-new-window:desktop-window-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const headerMatch = findUniqueMatch(
    source,
    /(const pendingMainReveals = \/\* @__PURE__ \*\/ new WeakMap\(\);)/g,
  );
  const createSignatureMatch = findUniqueMatch(
    source,
    /(const createWindow = fn\("desktop\.window\.createWindow"\)\(function\* )\(\)(\s*\{)/g,
  );
  const createBoundsMatch = findUniqueMatch(
    source,
    /(const restoredPersistedBounds = persistedBounds !== null && initialBounds === persistedBounds;\s*if \(persistedBounds !== null && initialBounds === DEFAULT_MAIN_WINDOW_SIZE\) yield\* logWindowWarning\("saved main window bounds could not be restored; using defaults"\);\s*if \(yield\* get\$4\(desktopState\.quitting\)\) return none\$1\(\);\s*const window = yield\* electronWindow\.create\(\{\s*)\.\.\.initialBounds,/g,
  );
  const closedMatch = findUniqueMatch(
    source,
    /(window\.on\("closed", \(\) => \{\s*if \(!backendHasStarted\) mainClosedDuringStartup = true;\s*clearDevelopmentLoadRetry\(\);\s*clearBoundsPersist\(\);\s*runPromise\(electronWindow\.clearMain\(some\(window\)\)\);\s*\}\);)/g,
  );
  const createMainMatch = findUniqueMatch(
    source,
    /(const createMain = gen\(function\* \(\) \{\s*const window = yield\* createWindow\(\);[\s\S]{0,260}?\}\)\.pipe\(withSpan\$2\("desktop\.window\.createMain"\)\);)/g,
  );
  const returnMatch = findUniqueMatch(
    source,
    /(return DesktopWindow\.of\(\{\s*createMain: createMain\.pipe\(flatMap\$1\(requireWindow\)\),)/g,
  );
  const zoomAndCmdMatch = findUniqueMatch(
    source,
    /(zoomMain: fn\("desktop\.window\.zoomMain"\)\(function\* \(direction\) \{\s*yield\* annotateCurrentSpan\(\{ direction \}\);\s*const window = yield\* )electronWindow\.main(;[\s\S]{0,200}?runMainContentsCommand: fn\("desktop\.window\.runMainContentsCommand"\)\(function\* \(command\) \{\s*yield\* annotateCurrentSpan\(\{ command \}\);\s*const window = yield\* )electronWindow\.main(;)/g,
  );

  if (
    !headerMatch ||
    !createSignatureMatch ||
    !createBoundsMatch ||
    !closedMatch ||
    !createMainMatch ||
    !returnMatch ||
    !zoomAndCmdMatch
  ) {
    return {
      status: "drift",
      reason: "Could not uniquely locate DesktopWindow multi-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  let updated = source;
  updated = updated.replace(
    headerMatch[1],
    `${headerMatch[1]}\n\t${marker}\n\tconst appWindows = /* @__PURE__ */ new Set();`,
  );
  updated = updated.replace(
    createSignatureMatch[0],
    `${createSignatureMatch[1]}(createOptions = {})${createSignatureMatch[2]}`,
  );
  updated = updated.replace(
    createBoundsMatch[0],
    `${createBoundsMatch[1]}...(() => {\n` +
      `\t\t\tif (!createOptions.cascade || appWindows.size === 0) return initialBounds;\n` +
      `\t\t\tconst liveWindows = [...appWindows].filter((candidate) => !candidate.isDestroyed());\n` +
      `\t\t\tif (liveWindows.length === 0) return initialBounds;\n` +
      `\t\t\tconst anchorBounds = typeof initialBounds.x === "number" && typeof initialBounds.y === "number" ? initialBounds : liveWindows[liveWindows.length - 1].getBounds();\n` +
      `\t\t\tconst step = 28 * (typeof initialBounds.x === "number" ? liveWindows.length : 1);\n` +
      `\t\t\tlet nextX = anchorBounds.x + step;\n` +
      `\t\t\tlet nextY = anchorBounds.y + step;\n` +
      `\t\t\ttry {\n` +
      `\t\t\t\tconst display = electron.screen.getDisplayMatching(anchorBounds);\n` +
      `\t\t\t\tconst area = display?.workArea;\n` +
      `\t\t\t\tif (area) {\n` +
      `\t\t\t\t\tconst maxX = Math.max(area.x, area.x + area.width - initialBounds.width);\n` +
      `\t\t\t\t\tconst maxY = Math.max(area.y, area.y + area.height - initialBounds.height);\n` +
      `\t\t\t\t\tnextX = Math.min(nextX, maxX);\n` +
      `\t\t\t\t\tnextY = Math.min(nextY, maxY);\n` +
      `\t\t\t\t}\n` +
      `\t\t\t} catch {}\n` +
      `\t\t\treturn { ...initialBounds, x: nextX, y: nextY };\n` +
      `\t\t})(),`,
  );
  updated = updated.replace(
    closedMatch[1],
    `appWindows.add(window);\n` +
      `\t\twindow.on("focus", () => {\n` +
      `\t\t\tflushMainWindowBounds = flushBoundsPersist;\n` +
      `\t\t\trunPromise(electronWindow.setMain(window));\n` +
      `\t\t});\n` +
      `\t\twindow.on("closed", () => {\n` +
      `\t\t\tappWindows.delete(window);\n` +
      `\t\t\tif (!backendHasStarted && appWindows.size === 0) mainClosedDuringStartup = true;\n` +
      `\t\t\tclearDevelopmentLoadRetry();\n` +
      `\t\t\tclearBoundsPersist();\n` +
      `\t\t\trunPromise(electronWindow.clearMain(some(window)));\n` +
      `\t\t});`,
  );
  updated = updated.replace(
    createMainMatch[1],
    `${createMainMatch[1]}\n` +
      `\tconst openNewWindow = gen(function* () {\n` +
      `\t\tif (yield* get$4(desktopState.quitting)) return none$1();\n` +
      `\t\tif (yield* waitingForBackend) return none$1();\n` +
      `\t\tconst window = yield* createWindow({ cascade: true });\n` +
      `\t\tif (isSome(window)) {\n` +
      `\t\t\tyield* electronWindow.setMain(window.value);\n` +
      `\t\t\tmainClosedDuringStartup = false;\n` +
      `\t\t\tyield* logWindowInfo("new window created");\n` +
      `\t\t\tyield* revealMain(window.value);\n` +
      `\t\t}\n` +
      `\t\treturn window;\n` +
      `\t}).pipe(mainWindowMutex.withPermits(1), withSpan$2("desktop.window.openNewWindow"));`,
  );
  updated = updated.replace(
    returnMatch[1],
    `${returnMatch[1]}\n\t\topenNewWindow: openNewWindow.pipe(asVoid),`,
  );
  updated = updated.replace(
    zoomAndCmdMatch[0],
    `${zoomAndCmdMatch[1]}focusedMainWindow${zoomAndCmdMatch[2]}focusedMainWindow${zoomAndCmdMatch[3]}`,
  );

  return { status: "applied", content: updated };
}

export function applySecondInstancePatch(source) {
  const marker = "/* t3code-new-window:second-instance */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const match = findUniqueMatch(
    source,
    /(handleSecondInstance\s*=\s*\(([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*if\s*\(\s*\2\?\.some\([\s\S]{0,200}?\)\s*\)\s*return;\s*)(runPromise\(gen\(function\*\s*\(\)\s*\{\s*const mainWindow = yield\* electronWindow\.currentMainOrFirst;\s*if\s*\(isSome\(mainWindow\)\)\s*yield\* electronWindow\.reveal\(mainWindow\.value\);\s*\}\)\);)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate handleSecondInstance in DesktopClerk.configure",
      content: source,
    };
  }

  const [fullMatch, prefix, argvName, revealBlock] = match;
  const replacement =
    `${prefix}${marker}` +
    `if (${argvName}?.some((value) => value === "--new-window" || value === "--t3code-new-window")) {\n` +
    `\t\t\t\trunPromise(gen(function* () {\n` +
    `\t\t\t\t\tyield* (yield* DesktopWindow).openNewWindow;\n` +
    `\t\t\t\t}).pipe(catchCause$2((cause) => logWarning$5("Could not open new window", cause))));\n` +
    `\t\t\t\treturn;\n` +
    `\t\t\t}\n` +
    `\t\t\t${revealBlock}`;

  const updated = source.slice(0, match.index) + replacement + source.slice(match.index + fullMatch.length);
  return { status: "applied", content: updated };
}

export function applyAppMenuNewWindowPatch(source, options = {}) {
  const accelerator = options.shortcutAccelerator ?? DEFAULT_SHORTCUT_ACCELERATOR;
  const marker = "/* t3code-new-window:app-menu */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const clickMatch = findUniqueMatch(
    source,
    /(const settingsClick = \(\) => \{\s*runMenuEffect\("open-settings", dispatchMenuAction\("open-settings"\)\);\s*\};)/g,
  );
  const fileMenuMatch = findUniqueMatch(
    source,
    /(template\.push\(\{\s*label:\s*"File",\s*submenu:\s*\[\s*)(\.\.\.environment\.platform === "darwin" \? \[\] : \[\{\s*label: "Settings\.\.\.",\s*accelerator: "CmdOrCtrl\+,",\s*click: settingsClick\s*\}, \{ type: "separator" \}\],[\s\S]{0,400}?)(environment\.platform === "darwin" \? \{\s*label: "Close Window",\s*click: \(_item, window\) => window\?\.close\(\)\s*\} : \{ role: "quit" \})/g,
  );

  if (!clickMatch || !fileMenuMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate File menu template in DesktopApplicationMenu",
      content: source,
    };
  }

  const newWindowHandler =
    `${clickMatch[1]}\n` +
    `\t\t${marker}\n` +
    `\t\tconst newWindowClick = () => {\n` +
    `\t\t\trunMenuEffect("new-window", gen(function* () {\n` +
    `\t\t\t\tyield* (yield* DesktopWindow).openNewWindow;\n` +
    `\t\t\t}));\n` +
    `\t\t};`;

  const accelPart = accelerator ? `accelerator: ${JSON.stringify(accelerator)}, ` : "";
  const newWindowItem = `{ label: "New Window", ${accelPart}click: newWindowClick }, `;
  const closeAndQuitItems =
    `{ label: "Close Window", click: (_item, window) => window?.close() },\n` +
    `\t\t\t\t...(environment.platform === "darwin" ? [] : [{ role: "quit" }])`;

  let updated = source;
  updated = updated.replace(clickMatch[1], newWindowHandler);

  const reFileMenuMatch = findUniqueMatch(
    updated,
    new RegExp(
      `(${escapeRegExp(fileMenuMatch[1])})(${escapeRegExp(fileMenuMatch[2])})(${escapeRegExp(fileMenuMatch[3])})`,
      "g",
    ),
  );
  if (!reFileMenuMatch) {
    return {
      status: "drift",
      reason: "Lost File menu anchor after inserting newWindowClick",
      content: source,
    };
  }

  updated =
    updated.slice(0, reFileMenuMatch.index) +
    reFileMenuMatch[1] +
    newWindowItem +
    reFileMenuMatch[2] +
    closeAndQuitItems +
    updated.slice(reFileMenuMatch.index + reFileMenuMatch[0].length);

  return { status: "applied", content: updated };
}

export function parseShortcutAccelerator(accelerator) {
  if (typeof accelerator !== "string" || accelerator.trim().length === 0) {
    return null;
  }

  const tokens = accelerator
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;

  const spec = {
    cmdOrCtrl: false,
    control: false,
    meta: false,
    alt: false,
    shift: false,
    key: null,
    code: null,
  };

  const keyAliases = {
    plus: "+",
    space: " ",
    return: "enter",
    esc: "escape",
    up: "arrowup",
    down: "arrowdown",
    left: "arrowleft",
    right: "arrowright",
  };

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "cmdorctrl" || lower === "commandorcontrol") {
      spec.cmdOrCtrl = true;
    } else if (lower === "ctrl" || lower === "control") {
      spec.control = true;
    } else if (lower === "cmd" || lower === "command" || lower === "meta" || lower === "super") {
      spec.meta = true;
    } else if (lower === "alt" || lower === "option" || lower === "altgr") {
      spec.alt = true;
    } else if (lower === "shift") {
      spec.shift = true;
    } else {
      if (spec.key !== null) return null;
      spec.key = keyAliases[lower] ?? lower;
      if (/^[a-z]$/i.test(token)) {
        spec.code = `Key${token.toUpperCase()}`;
      } else if (/^[0-9]$/.test(token)) {
        spec.code = `Digit${token}`;
      }
    }
  }

  return spec.key ? spec : null;
}

export function applyWindowShortcutNewWindowPatch(source, options = {}) {
  const accelerator = options.shortcutAccelerator ?? DEFAULT_SHORTCUT_ACCELERATOR;
  const marker = "/* t3code-new-window:window-shortcut */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const parsed = parseShortcutAccelerator(accelerator);
  if (!parsed) {
    return {
      status: "drift",
      reason: `Unsupported shortcutAccelerator value: ${JSON.stringify(accelerator)}`,
      content: source,
    };
  }

  const match = findUniqueMatch(
    source,
    /(window\.webContents\.on\("before-input-event",\s*\(([A-Za-z_$][\w$]*),\s*([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*quitShortcutHandler\(\2,\s*\3\);\s*)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window before-input-event handler in DesktopWindow",
      content: source,
    };
  }

  const [fullMatch, prefix, eventVar, inputVar] = match;
  const injected =
    `${prefix}${marker}\n` +
    `\t\t\tconst __t3Shortcut = ${JSON.stringify(parsed)};\n` +
    `\t\t\tconst __t3ExpectCtrl = __t3Shortcut.control || (__t3Shortcut.cmdOrCtrl && environment.platform !== "darwin");\n` +
    `\t\t\tconst __t3ExpectMeta = __t3Shortcut.meta || (__t3Shortcut.cmdOrCtrl && environment.platform === "darwin");\n` +
    `\t\t\tconst __t3KeyLower = typeof ${inputVar}.key === "string" ? ${inputVar}.key.toLowerCase() : "";\n` +
    `\t\t\tconst __t3KeyMatches = __t3KeyLower === __t3Shortcut.key || (__t3Shortcut.code !== null && ${inputVar}.code === __t3Shortcut.code);\n` +
    `\t\t\tif (${inputVar}.type === "keyDown" && !${inputVar}.isComposing && Boolean(${inputVar}.control) === __t3ExpectCtrl && Boolean(${inputVar}.meta) === __t3ExpectMeta && Boolean(${inputVar}.alt) === __t3Shortcut.alt && Boolean(${inputVar}.shift) === __t3Shortcut.shift && __t3KeyMatches) {\n` +
    `\t\t\t\t${eventVar}.preventDefault();\n` +
    `\t\t\t\twindow.webContents.setIgnoreMenuShortcuts(true);\n` +
    `\t\t\t\tif (!${inputVar}.isAutoRepeat) runPromise(openNewWindow.pipe(catchCause$2((cause) => logWindowWarning("failed to open new window", { cause }))));\n` +
    `\t\t\t\treturn;\n` +
    `\t\t\t}\n\t\t\t`;

  const updated = source.slice(0, match.index) + injected + source.slice(match.index + fullMatch.length);
  return { status: "applied", content: updated };
}

export const PATCH_DESCRIPTORS = [
  {
    id: "electron-window-multi",
    file: "dist-electron/main.cjs",
    flag: "enableMultiWindow",
    apply: (source) => applyElectronWindowMultiPatch(source),
  },
  {
    id: "preview-manager-multi",
    file: "dist-electron/main.cjs",
    flag: "enableMultiWindow",
    apply: (source) => applyPreviewManagerMultiPatch(source),
  },
  {
    id: "window-ipc-multi",
    file: "dist-electron/main.cjs",
    flag: "enableMultiWindow",
    apply: (source) => applyWindowIpcMultiPatch(source),
  },
  {
    id: "desktop-window-multi",
    file: "dist-electron/main.cjs",
    flag: "enableMultiWindow",
    apply: (source) => applyDesktopWindowMultiPatch(source),
  },
  {
    id: "second-instance",
    file: "dist-electron/main.cjs",
    flag: "enableDesktopAction",
    apply: (source) => applySecondInstancePatch(source),
  },
  {
    id: "app-menu-new-window",
    file: "dist-electron/main.cjs",
    flag: "enableShortcut",
    apply: (source, opts) => applyAppMenuNewWindowPatch(source, opts),
  },
  {
    id: "window-shortcut-new-window",
    file: "dist-electron/main.cjs",
    flag: "enableShortcut",
    apply: (source, opts) => applyWindowShortcutNewWindowPatch(source, opts),
  },
];
