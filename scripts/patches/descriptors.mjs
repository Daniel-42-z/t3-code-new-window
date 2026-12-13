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
    /clearMain:\s*fn\("ElectronWindow\.clearMain"\)\(function\(([A-Za-z_$][\w$]*)\)\s*\{\s*return\s+(update(?:\$\d+)?)\(\s*mainWindowRef\s*,\s*\(([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*if\s*\(\s*isNone\(\3\)\s*\)\s*return\s+\3;\s*if\s*\(\s*isSome\(\1\)\s*&&\s*\3\.value\s*!==\s*\1\.value\s*\)\s*return\s+\3;\s*(return\s+(none(?:\$\d+)?)\(\)\s*;)\s*\}\s*\);\s*\}\)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate ElectronWindow.clearMain in dist-electron/main.cjs",
      content: source,
    };
  }

  const [fullMatch, , , currentVar, returnNoneStmt, noneFn] = match;
  const replacement =
    `${marker}` +
    `const __t3NextMain = electron.BrowserWindow.getAllWindows().find((candidate) => candidate !== ${currentVar}.value && !candidate.isDestroyed() && !auxiliaryWindows.has(candidate)); ` +
    `return __t3NextMain ? some(__t3NextMain) : ${noneFn}();`;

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
    /(const annotationThemeRef = yield\* (make(?:\$\d+)?)\(DEFAULT_ANNOTATION_THEME\);\s*const annotationSendEnabled = [^;]+;\s*const mainWindowRef = yield\* \2\((none(?:\$\d+)?)\(\)\);)/g,
  );
  const throttleMatch = findUniqueMatch(
    source,
    /(const setFrameCaptureBackgroundThrottling = fnUntraced\(function\* \(enabled\) \{\s*const mainWindow = yield\* (get(?:\$\d+)?)\(mainWindowRef\);\s*if \(isNone\(mainWindow\)\) return;\s*yield\* setWindowBackgroundThrottling\(mainWindow\.value, enabled\);\s*\}\);)/g,
  );
  const setMainMatch = findUniqueMatch(
    source,
    /(yield\* (set(?:\$\d+)?)\(mainWindowRef, some\(window\)\);\s*currentMainWindow = window;\s*frameCaptureWindowOpen = true;\s*window\.once\("closed", \(\) => \{\s*if \(currentMainWindow !== window\) return;\s*currentMainWindow = void 0;\s*frameCaptureWindowOpen = false;\s*mainWindowCleanupFiber = runFork\((all(?:\$\d+)?)\(\[closeAllPictureInPicture\(\), stopAllRecordings\(\)\], \{\s*concurrency: "unbounded",\s*discard: true\s*\}\)\.pipe\((ignore(?:\$\d+)?)\)\);\s*\}\);)/g,
  );
  const registerMatch = findUniqueMatch(
    source,
    /(const registerWebviewUnlocked = fn\("PreviewManager\.registerWebviewUnlocked"\)\([\s\S]{0,600}?const wc = electron\.webContents\.fromId\(webContentsId\);\s*const mainWindow = yield\* (get(?:\$\d+)?)\(mainWindowRef\);\s*)(if \(!wc \|\| wc\.isDestroyed\(\) \|\| wc\.getType\(\) !== "webview" \|\| isSome\(mainWindow\) && wc\.hostWebContents !== mainWindow\.value\.webContents\))/g,
  );
  const voiceMatch = findUniqueMatch(
    source,
    /(const onVoiceEvent = \(_event, value\) => \{[\s\S]{0,400}?runFork\(gen\(function\* \(\) \{\s*)(const window = yield\* (get(?:\$\d+)?)\(mainWindowRef\);\s*if \(isNone\(window\) \|\| window\.value\.isDestroyed\(\)\) return;\s*yield\* attempt\(\{\s*operation: "annotationVoice\.forward",\s*tabId\s*\}, \(\) => window\.value\.webContents\.send\(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded\.value\)\)\.pipe\((ignore(?:\$\d+)?)\);)/g,
  );

  if (!refMatch || !throttleMatch || !setMainMatch || !registerMatch || !voiceMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate PreviewManager single-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  const noneFn = refMatch[3];
  const getFn = throttleMatch[2];
  const setFn = setMainMatch[2];
  const allFn = setMainMatch[3];
  const ignoreFn = setMainMatch[4];
  const voiceGetFn = voiceMatch[3];
  const voiceIgnoreFn = voiceMatch[4];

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
      `\t\t\tconst mainWindow = yield* ${getFn}(mainWindowRef);\n` +
      `\t\t\tif (isSome(mainWindow)) yield* setWindowBackgroundThrottling(mainWindow.value, enabled);\n` +
      `\t\t}\n` +
      `\t});`,
  );
  updated = updated.replace(
    setMainMatch[1],
    `mainWindows.add(window);\n` +
      `\t\t\tyield* ${setFn}(mainWindowRef, some(window));\n` +
      `\t\t\tcurrentMainWindow = window;\n` +
      `\t\t\tframeCaptureWindowOpen = true;\n` +
      `\t\t\twindow.once("closed", () => {\n` +
      `\t\t\t\tmainWindows.delete(window);\n` +
      `\t\t\t\tfor (const candidate of [...mainWindows]) if (candidate.isDestroyed()) mainWindows.delete(candidate);\n` +
      `\t\t\t\tif (mainWindows.size > 0) {\n` +
      `\t\t\t\t\tif (currentMainWindow === window) {\n` +
      `\t\t\t\t\t\tconst nextWindow = mainWindows.values().next().value;\n` +
      `\t\t\t\t\t\tcurrentMainWindow = nextWindow;\n` +
      `\t\t\t\t\t\trunFork(${setFn}(mainWindowRef, some(nextWindow)));\n` +
      `\t\t\t\t\t}\n` +
      `\t\t\t\t\treturn;\n` +
      `\t\t\t\t}\n` +
      `\t\t\t\tcurrentMainWindow = void 0;\n` +
      `\t\t\t\tframeCaptureWindowOpen = false;\n` +
      `\t\t\t\trunFork(${setFn}(mainWindowRef, ${noneFn}()));\n` +
      `\t\t\t\tmainWindowCleanupFiber = runFork(${allFn}([closeAllPictureInPicture(), stopAllRecordings()], {\n` +
      `\t\t\t\t\tconcurrency: "unbounded",\n` +
      `\t\t\t\t\tdiscard: true\n` +
      `\t\t\t\t}).pipe(${ignoreFn}));\n` +
      `\t\t\t});`,
  );
  updated = updated.replace(
    registerMatch[3],
    `const __t3HasHostWindow = mainWindows.size > 0 ? [...mainWindows].some((candidate) => !candidate.isDestroyed() && candidate.webContents === wc?.hostWebContents) : isNone(mainWindow) || wc?.hostWebContents === mainWindow.value.webContents;\n` +
      `\t\tif (!wc || wc.isDestroyed() || wc.getType() !== "webview" || !__t3HasHostWindow)`,
  );
  updated = updated.replace(
    voiceMatch[2],
    `const __t3HostWindow = wc.hostWebContents ? electron.BrowserWindow.fromWebContents(wc.hostWebContents) : null;\n` +
      `\t\t\t\t\tconst window = __t3HostWindow && !__t3HostWindow.isDestroyed() ? some(__t3HostWindow) : yield* ${voiceGetFn}(mainWindowRef);\n` +
      `\t\t\t\t\tif (isNone(window) || window.value.isDestroyed()) return;\n` +
      `\t\t\t\t\tyield* attempt({\n` +
      `\t\t\t\t\t\toperation: "annotationVoice.forward",\n` +
      `\t\t\t\t\t\ttabId\n` +
      `\t\t\t\t\t}, () => window.value.webContents.send(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded.value)).pipe(${voiceIgnoreFn});`,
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
    /(const pasteAsText = makeIpcMethod\(\{\s*channel: PASTE_AS_TEXT_CHANNEL,\s*payload: (?:UndefinedOr\(String(?:\$\d+)?\)|Undefined),\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.pasteAsText"\)\(function\* \([A-Za-z_$][\w$]*, event\) \{\s*)(const window = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| window\.value\.isDestroyed\(\) \|\| window\.value\.webContents\.id !== event\.sender\.id\) return;)/g,
  );
  const revealMatch = findUniqueMatch(
    source,
    /(const revealWindow = makeIpcMethod\(\{\s*channel: REVEAL_WINDOW_CHANNEL,\s*payload: Undefined,\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.revealWindow"\)\(function\* \(_input, event\) \{\s*const electronWindow = yield\* ElectronWindow;\s*)(const window = yield\* electronWindow\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| window\.value\.webContents\.id !== event\.sender\.id\) return;\s*yield\* electronWindow\.reveal\(window\.value\);)/g,
  );
  const fsMatch = findUniqueMatch(
    source,
    /(const syncHtmlFullscreen = makeIpcMethod\(\{\s*channel: SYNC_HTML_FULLSCREEN_CHANNEL,\s*payload: Boolean(?:\$\d+)?,\s*result: Void,\s*handler: fn\("desktop\.ipc\.window\.syncHtmlFullscreen"\)\(function\* \(fullscreen, event\) \{\s*)(const main = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(main\) \|\| main\.value\.isDestroyed\(\) \|\| main\.value\.webContents\.id !== event\.sender\.id\) return;\s*const window = main\.value;)/g,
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
      `\t\tconst __t3SenderWindow = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
      `\t\tif (!__t3SenderWindow || __t3SenderWindow.isDestroyed() || __t3SenderWindow.webContents.id !== event.sender.id) return;\n` +
      `\t\tconst window = some(__t3SenderWindow);`,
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
  const currentMainMatch = findUniqueMatch(
    source,
    /(const currentMainWindow = electronWindow\.currentMainOrFirst\.pipe\((flatMap(?:\$\d+)?)\(withoutSplash\)\);)/g,
  );
  const createSignatureMatch = findUniqueMatch(
    source,
    /(const createWindow = fn\("desktop\.window\.createWindow"\)\(function\* )\(\)(\s*\{)/g,
  );
  const createBoundsMatch = findUniqueMatch(
    source,
    /(const restoredPersistedBounds = persistedBounds !== null && initialBounds === persistedBounds;\s*if \(persistedBounds !== null && initialBounds === DEFAULT_MAIN_WINDOW_SIZE\) yield\* logWindowWarning\("saved main window bounds could not be restored; using defaults"\);\s*if \(yield\* (get(?:\$\d+)?)\(desktopState\.quitting\)\) return (none(?:\$\d+)?)\(\);\s*const window = yield\* electronWindow\.create\(\{\s*)\.\.\.initialBounds,/g,
  );
  const closedMatch = findUniqueMatch(
    source,
    /(window\.on\("closed", \(\) => \{\s*(closeThreadPopouts\(\);\s*)?if \(!backendHasStarted\) mainClosedDuringStartup = true;\s*clearDevelopmentLoadRetry\(\);\s*clearBoundsPersist\(\);\s*(if \(remoteRequestHeaderOwner === window\) \{\s*remoteRequestHeaderOwner = null;\s*detachRemoteRequestHeaders\(\);\s*\}\s*)?runPromise\(electronWindow\.clearMain\(some\(window\)\)\);\s*\}\);)/g,
  );
  const createMainMatch = findUniqueMatch(
    source,
    /(const createMain = gen\(function\* \(\) \{\s*const window = yield\* createWindow\(\);[\s\S]{0,260}?\}\)\.pipe\((withSpan(?:\$\d+)?)\("desktop\.window\.createMain"\)\);)/g,
  );
  const returnMatch = findUniqueMatch(
    source,
    /(return DesktopWindow\.of\(\{\s*createMain: createMain\.pipe\((flatMap(?:\$\d+)?)\(requireWindow\)\),)/g,
  );
  const zoomMainMatch = findUniqueMatch(
    source,
    /(zoomMain: fn\("desktop\.window\.zoomMain"\)\(function\* \(direction\) \{\s*yield\* annotateCurrentSpan\(\{ direction \}\);\s*const window = yield\* )electronWindow\.main(;)/g,
  );
  const runCmdMatch = findUniqueMatch(
    source,
    /(runMainContentsCommand: fn\("desktop\.window\.runMainContentsCommand"\)\(function\* \(command\) \{\s*yield\* annotateCurrentSpan\(\{ command \}\);\s*const window = yield\* )electronWindow\.main(;)/g,
  );

  if (
    !headerMatch ||
    !currentMainMatch ||
    !createSignatureMatch ||
    !createBoundsMatch ||
    !closedMatch ||
    !createMainMatch ||
    !returnMatch ||
    !zoomMainMatch ||
    !runCmdMatch
  ) {
    return {
      status: "drift",
      reason: "Could not uniquely locate DesktopWindow multi-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  const flatMapFn = currentMainMatch[2];
  const getFn = createBoundsMatch[2];
  const noneFn = createBoundsMatch[3];
  const withSpanFn = createMainMatch[2];
  const closeThreadPopoutsCall = closedMatch[2] ?? "";
  const hasRemoteHeaderOwner = Boolean(closedMatch[3]);

  const stripHeadersMatch = hasRemoteHeaderOwner
    ? findUniqueMatch(
        source,
        /(function stripDesktopOriginHeaders\(policy, details\) \{\s*)(if \(details\.webContentsId !== policy\.mainWebContentsId\) return void 0;)/g,
      )
    : null;
  const installHeadersMatch = hasRemoteHeaderOwner
    ? findUniqueMatch(
        source,
        /(const detachRemoteRequestHeaders = installMainWindowRemoteRequestHeaderPolicy\(window\.webContents\.session, \{\s*desktopOrigin: [^,]+,\s*)(mainWebContentsId: window\.webContents\.id,)/g,
      )
    : null;

  if (hasRemoteHeaderOwner && (!stripHeadersMatch || !installHeadersMatch)) {
    return {
      status: "drift",
      reason: "Could not uniquely locate remote request header policy hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  let updated = source;
  if (hasRemoteHeaderOwner) {
    updated = updated.replace(
      stripHeadersMatch[0],
      `${stripHeadersMatch[1]}if (policy.mainWebContentsIds ? !policy.mainWebContentsIds.has(details.webContentsId) : details.webContentsId !== policy.mainWebContentsId) return void 0;`,
    );
    updated = updated.replace(
      installHeadersMatch[0],
      `${installHeadersMatch[1]}${installHeadersMatch[2]}\n\t\t\tmainWebContentsIds: appWindowWebContentsIds,`,
    );
  }

  updated = updated.replace(
    headerMatch[1],
    `${headerMatch[1]}\n\t${marker}\n\tconst appWindows = /* @__PURE__ */ new Set();\n\tconst appWindowWebContentsIds = /* @__PURE__ */ new Set();`,
  );
  updated = updated.replace(
    currentMainMatch[1],
    `${currentMainMatch[1]}\n\tconst __t3FocusedMainWindow = electronWindow.focusedMainOrFirst.pipe(${flatMapFn}(withoutSplash));`,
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

  const remoteHeaderCloseBlock = hasRemoteHeaderOwner
    ? `\t\t\tif (remoteRequestHeaderOwner === window) {\n` +
      `\t\t\t\tif (appWindows.size === 0) {\n` +
      `\t\t\t\t\tremoteRequestHeaderOwner = null;\n` +
      `\t\t\t\t\tdetachRemoteRequestHeaders();\n` +
      `\t\t\t\t} else {\n` +
      `\t\t\t\t\tremoteRequestHeaderOwner = appWindows.values().next().value ?? null;\n` +
      `\t\t\t\t}\n` +
      `\t\t\t}\n`
    : "";

  updated = updated.replace(
    closedMatch[1],
    `const __t3WindowWebContentsId = window.webContents.id;\n` +
      `\t\tappWindows.add(window);\n` +
      `\t\tappWindowWebContentsIds.add(__t3WindowWebContentsId);\n` +
      `\t\twindow.on("focus", () => {\n` +
      `\t\t\tflushMainWindowBounds = flushBoundsPersist;\n` +
      `\t\t\trunPromise(electronWindow.setMain(window));\n` +
      `\t\t});\n` +
      `\t\twindow.on("closed", () => {\n` +
      `\t\t\tappWindows.delete(window);\n` +
      `\t\t\tappWindowWebContentsIds.delete(__t3WindowWebContentsId);\n` +
      (closeThreadPopoutsCall ? `\t\t\tif (appWindows.size === 0) ${closeThreadPopoutsCall.trim()}\n` : "") +
      `\t\t\tif (!backendHasStarted && appWindows.size === 0) mainClosedDuringStartup = true;\n` +
      `\t\t\tclearDevelopmentLoadRetry();\n` +
      `\t\t\tclearBoundsPersist();\n` +
      remoteHeaderCloseBlock +
      `\t\t\trunPromise(electronWindow.clearMain(some(window)));\n` +
      `\t\t});`,
  );
  updated = updated.replace(
    createMainMatch[1],
    `${createMainMatch[1]}\n` +
      `\tconst openNewWindow = gen(function* () {\n` +
      `\t\tif (yield* ${getFn}(desktopState.quitting)) return ${noneFn}();\n` +
      `\t\tif (yield* waitingForBackend) return ${noneFn}();\n` +
      `\t\tconst window = yield* createWindow({ cascade: true });\n` +
      `\t\tif (isSome(window)) {\n` +
      `\t\t\tyield* electronWindow.setMain(window.value);\n` +
      `\t\t\tmainClosedDuringStartup = false;\n` +
      `\t\t\tyield* logWindowInfo("new window created");\n` +
      `\t\t\tyield* revealMain(window.value);\n` +
      `\t\t}\n` +
      `\t\treturn window;\n` +
      `\t}).pipe(mainWindowMutex.withPermits(1), ${withSpanFn}("desktop.window.openNewWindow"));`,
  );
  updated = updated.replace(
    returnMatch[1],
    `${returnMatch[1]}\n\t\topenNewWindow: openNewWindow.pipe(asVoid),`,
  );
  updated = updated.replace(
    zoomMainMatch[0],
    `${zoomMainMatch[1]}__t3FocusedMainWindow${zoomMainMatch[2]}`,
  );
  updated = updated.replace(
    runCmdMatch[0],
    `${runCmdMatch[1]}__t3FocusedMainWindow${runCmdMatch[2]}`,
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
    /(handleSecondInstance\s*=\s*\(([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*(?:if\s*\(\s*\2\?\.includes\([^)]+\)\s*\)\s*return;\s*)?if\s*\(\s*\2\?\.some\([\s\S]{0,200}?\)\s*\)\s*return;\s*)(runPromise\(gen\(function\*\s*\(\)\s*\{\s*const mainWindow = yield\* electronWindow\.currentMainOrFirst;\s*if\s*\(isSome\(mainWindow\)\)\s*yield\* electronWindow\.reveal\(mainWindow\.value\);\s*\}\)\);)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate handleSecondInstance in DesktopClerk.configure",
      content: source,
    };
  }

  const catchMatch = source
    .slice(Math.max(0, match.index - 2000), match.index)
    .match(/\.pipe\((catchCause(?:\$\d+)?)\(\(cause\) => (logWarning(?:\$\d+)?)\(/);
  const catchCauseFn = catchMatch?.[1] ?? "catchCause$2";
  const logWarningFn = catchMatch?.[2] ?? "logWarning$5";

  const [fullMatch, prefix, argvName, revealBlock] = match;
  const replacement =
    `${prefix}${marker}` +
    `if (${argvName}?.some((value) => value === "--new-window" || value === "--t3code-new-window")) {\n` +
    `\t\t\t\trunPromise(gen(function* () {\n` +
    `\t\t\t\t\tyield* (yield* DesktopWindow).openNewWindow;\n` +
    `\t\t\t\t}).pipe(${catchCauseFn}((cause) => ${logWarningFn}("Could not open new window", cause))));\n` +
    `\t\t\t\treturn;\n` +
    `\t\t\t}\n` +
    `\t\t\t${revealBlock}`;

  const updated = source.slice(0, match.index) + replacement + source.slice(match.index + fullMatch.length);
  return { status: "applied", content: updated };
}

/**
 * Builds a regex fragment matching a plain string menu label or a Lingui
 * `m(msg(...))` expression (either call-style or tagged-template).
 */
function localizedLabelPattern(label) {
  const escaped = escapeRegExp(label);
  return `(?:"${escaped}"|m\\(msg\\("${escaped}"[^)]*\\)\\)|m\\(msg(?:\\([^)]*\\))?\`${escaped}\`\\))`;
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
  const fileLabel = localizedLabelPattern("File");
  const settingsLabel = localizedLabelPattern("Settings...");
  const closeWindowLabel = localizedLabelPattern("Close Window");
  const fileMenuMatch = findUniqueMatch(
    source,
    new RegExp(
      `(template\\.push\\(\\{\\s*label:\\s*${fileLabel},\\s*submenu:\\s*\\[\\s*)(\\.\\.\\.environment\\.platform === "darwin" \\? \\[\\] : \\[\\{\\s*label: ${settingsLabel},\\s*accelerator: "CmdOrCtrl\\+,",\\s*click: settingsClick\\s*\\}, \\{ type: "separator" \\}\\],[\\s\\S]{0,500}?)environment\\.platform === "darwin" \\? (\\{\\s*label: ${closeWindowLabel},\\s*click: \\(_item, window\\) => window\\?\\.close\\(\\)\\s*\\}) : (\\{\\s*role: "quit"(?:[^{}]|\\{[^{}]*\\})*\\})`,
      "g",
    ),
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
  const closeItem = fileMenuMatch[3];
  const quitItem = fileMenuMatch[4];
  const closeAndQuitItems =
    `${closeItem},\n` +
    `\t\t\t\t...(environment.platform === "darwin" ? [] : [${quitItem}])`;

  let updated = source;
  updated = updated.replace(clickMatch[1], newWindowHandler);

  const reFileMenuMatch = findUniqueMatch(
    updated,
    new RegExp(escapeRegExp(fileMenuMatch[0]), "g"),
  );
  if (!reFileMenuMatch) {
    return {
      status: "drift",
      reason: "Lost File menu anchor after inserting newWindowClick",
      content: source,
    };
  }

  const replacementMenu =
    fileMenuMatch[1] + newWindowItem + fileMenuMatch[2] + closeAndQuitItems;
  updated =
    updated.slice(0, reFileMenuMatch.index) +
    replacementMenu +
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
    /(window\.webContents\.on\("before-input-event",\s*\(([A-Za-z_$][\w$]*),\s*([A-Za-z_$][\w$]*)\)\s*=>\s*\{\s*quitShortcutHandler\(\2,\s*\3\);\s*(?:if\s*\(window\.isDestroyed\(\)\)\s*return;\s*)?)/g,
  );
  if (!match) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window before-input-event handler in DesktopWindow",
      content: source,
    };
  }

  const catchMatch =
    source.match(
      /\b(catchCause(?:\$\d+)?)\s*=\s*\/\*\s*#__PURE__\s*\*\/\s*dual\(2,\s*\([^)]*\)\s*=>\s*catchCauseUnary/,
    ) ??
    source.match(/\.pipe\((catchCause(?:\$\d+)?)\(\(cause\)\s*=>\s*logWarning/) ??
    source.match(/\b(catchCause(?:\$\d+)?)\b/);
  const catchCauseFn = catchMatch?.[1] ?? "catchCause$2";

  const [fullMatch, prefix, eventVar, inputVar] = match;
  const injected =
    `${prefix}${marker}\n` +
    `\t\t\tif (window.isDestroyed()) return;\n` +
    `\t\t\tconst __t3Shortcut = ${JSON.stringify(parsed)};\n` +
    `\t\t\tconst __t3ExpectCtrl = __t3Shortcut.control || (__t3Shortcut.cmdOrCtrl && environment.platform !== "darwin");\n` +
    `\t\t\tconst __t3ExpectMeta = __t3Shortcut.meta || (__t3Shortcut.cmdOrCtrl && environment.platform === "darwin");\n` +
    `\t\t\tconst __t3KeyLower = typeof ${inputVar}.key === "string" ? ${inputVar}.key.toLowerCase() : "";\n` +
    `\t\t\tconst __t3KeyMatches = __t3KeyLower === __t3Shortcut.key || (__t3Shortcut.code !== null && ${inputVar}.code === __t3Shortcut.code);\n` +
    `\t\t\tif (${inputVar}.type === "keyDown" && !${inputVar}.isComposing && Boolean(${inputVar}.control) === __t3ExpectCtrl && Boolean(${inputVar}.meta) === __t3ExpectMeta && Boolean(${inputVar}.alt) === __t3Shortcut.alt && Boolean(${inputVar}.shift) === __t3Shortcut.shift && __t3KeyMatches) {\n` +
    `\t\t\t\t${eventVar}.preventDefault();\n` +
    `\t\t\t\twindow.webContents.setIgnoreMenuShortcuts(true);\n` +
    `\t\t\t\tif (!${inputVar}.isAutoRepeat) runPromise(openNewWindow.pipe(${catchCauseFn}((cause) => logWindowWarning("failed to open new window", { cause }))));\n` +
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
