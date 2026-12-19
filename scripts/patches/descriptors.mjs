import {
  applySpanEdits,
  escapeRegExp,
  findBlocks,
  findUniqueBlock,
  findUniqueMatch,
  resolveEffectSymbol,
  sliceModule,
  splitTopLevelArrayElements,
  splitTopLevelTernary,
} from "./js-match.mjs";

export const NEW_WINDOW_ARGS = ["--new-window", "--t3code-new-window"];
export const DEFAULT_SHORTCUT_ACCELERATOR = "CmdOrCtrl+Alt+N";

const EFFECT_CATCH_CAUSE_PATTERNS = [
  /\b(catchCause(?:\$\d+)?)\s*=\s*\/\*\s*#__PURE__\s*\*\/\s*dual\(2,\s*\([^)]*\)\s*=>\s*catchCauseUnary/,
];

const CATCH_CAUSE_USAGE_PATTERNS = [
  /\.pipe\((catchCause(?:\$\d+)?)\(\(cause\)\s*=>\s*logWarning(?:\$\d+)?\(/,
];

const LOG_WARNING_USAGE_PATTERNS = [
  /\.pipe\(catchCause(?:\$\d+)?\(\(cause\)\s*=>\s*(logWarning(?:\$\d+)?)\(/,
];

function resolveCatchCauseSymbol(fullSource, scopeText) {
  return resolveEffectSymbol(fullSource, scopeText, "catchCause", {
    scopeUsagePatterns: CATCH_CAUSE_USAGE_PATTERNS,
    canonicalPatterns: EFFECT_CATCH_CAUSE_PATTERNS,
  });
}

function resolveLogWarningSymbol(fullSource, scopeText) {
  return resolveEffectSymbol(fullSource, scopeText, "logWarning", {
    scopeUsagePatterns: LOG_WARNING_USAGE_PATTERNS,
    allowAnyScopeIdentifier: true,
  });
}

/**
 * Builds a regex fragment matching a plain string menu label or a Lingui
 * `m(msg(...))` expression (either call-style or tagged-template).
 */
function localizedLabelPattern(label) {
  const escaped = escapeRegExp(label);
  return `(?:"${escaped}"|m\\(msg\\("${escaped}"[^)]*\\)\\)|m\\(msg(?:\\([^)]*\\))?\`${escaped}\`\\))`;
}

export function applyElectronWindowMultiPatch(source) {
  const marker = "/* t3code-new-window:electron-window-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const mod = sliceModule(source, "src/electron/ElectronWindow.ts");
  const clearMainBlock = findUniqueBlock(
    mod.text,
    /clearMain:\s*fn\("ElectronWindow\.clearMain"\)\s*\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  if (!clearMainBlock) {
    return {
      status: "drift",
      reason: "Could not uniquely locate ElectronWindow.clearMain in dist-electron/main.cjs",
      content: source,
    };
  }

  const updateBlock = findUniqueBlock(
    clearMainBlock.body,
    /\bupdate(?:\$\d+)?\(\s*mainWindowRef\s*,\s*\(([A-Za-z_$][\w$]*)\)\s*=>\s*\{/,
    { baseOffset: clearMainBlock.bodyStart },
  );
  const returnNoneMatch = updateBlock
    ? findUniqueMatch(
        updateBlock.body,
        /\breturn\s+(none(?:\$\d+)?)\(\)\s*;/,
        updateBlock.bodyStart,
      )
    : null;
  if (!updateBlock || !returnNoneMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate clearMain return none() statement in ElectronWindow.clearMain",
      content: source,
    };
  }

  const currentVar = updateBlock.match[1];
  const noneFn = returnNoneMatch.match[1];
  const replacement =
    `${marker}` +
    `const __t3NextMain = electron.BrowserWindow.getAllWindows().find((candidate) => candidate !== ${currentVar}.value && !candidate.isDestroyed() && !auxiliaryWindows.has(candidate)); ` +
    `return __t3NextMain ? some(__t3NextMain) : ${noneFn}();`;

  const updated = applySpanEdits(source, [
    { start: returnNoneMatch.start, end: returnNoneMatch.end, replacement },
  ]);
  return { status: "applied", content: updated };
}

export function applyPreviewManagerMultiPatch(source) {
  const marker = "/* t3code-new-window:preview-manager-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const mod = sliceModule(source, "src/preview/Manager.ts");

  const refMatch = findUniqueMatch(
    mod.text,
    /const mainWindowRef = yield\* (make(?:\$\d+)?)\((none(?:\$\d+)?)\(\)\);/,
    mod.start,
  );
  const throttleBlock = findUniqueBlock(
    mod.text,
    /const setFrameCaptureBackgroundThrottling = fnUntraced\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const throttleGetMatch = throttleBlock
    ? findUniqueMatch(throttleBlock.body, /\byield\*\s+(get(?:\$\d+)?)\(mainWindowRef\)/)
    : null;

  const setMainBlock = findUniqueBlock(
    mod.text,
    /const setMainWindow = fn\("PreviewManager\.setMainWindow"\)\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const setMainStmt = setMainBlock
    ? findUniqueMatch(
        setMainBlock.body,
        /yield\* (set(?:\$\d+)?)\(mainWindowRef, some\(window\)\);/,
        setMainBlock.bodyStart,
      )
    : null;
  const setMainClosedBlock = setMainBlock
    ? findUniqueBlock(setMainBlock.body, /window\.once\("closed",\s*\(\)\s*=>\s*\{/, {
        baseOffset: setMainBlock.bodyStart,
        maxGap: 20,
      })
    : null;
  const setMainCleanupMatch = setMainClosedBlock
    ? findUniqueMatch(
        setMainClosedBlock.body,
        /\b(all(?:\$\d+)?)\(\[closeAllPictureInPicture\(\), stopAllRecordings\(\)\][\s\S]*?\.pipe\((ignore(?:\$\d+)?)\)/,
      )
    : null;

  const registerBlock = findUniqueBlock(
    mod.text,
    /const registerWebviewUnlocked = fn\("PreviewManager\.registerWebviewUnlocked"\)\(/,
    { baseOffset: mod.start, maxGap: 200 },
  );
  const registerIfBlock = registerBlock
    ? findUniqueBlock(registerBlock.body, /\bif\s*\(/, {
        openChar: "(",
        closeChar: ")",
        baseOffset: registerBlock.bodyStart,
        maxGap: 16,
        predicate: (b) => b.body.includes("wc.hostWebContents !== mainWindow.value.webContents"),
      })
    : null;

  const voiceBlock = findUniqueBlock(
    mod.text,
    /const onVoiceEvent = \([^)]*\)\s*=>\s*\{/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const voiceGetMatch = voiceBlock
    ? findUniqueMatch(
        voiceBlock.body,
        /const window = yield\* (get(?:\$\d+)?)\(mainWindowRef\);/,
        voiceBlock.bodyStart,
      )
    : null;
  const voiceForwardMatch = voiceBlock
    ? findUniqueMatch(
        voiceBlock.body,
        /const window = yield\* (get(?:\$\d+)?)\(mainWindowRef\);\s*if \(isNone\(window\) \|\| window\.value\.isDestroyed\(\)\) return;\s*yield\* attempt\(\{\s*operation: "annotationVoice\.forward",\s*tabId\s*\}, \(\) => window\.value\.webContents\.send\(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded\.value\)\)\.pipe\((ignore(?:\$\d+)?)\);/,
        voiceBlock.bodyStart,
      )
    : null;

  if (
    !refMatch ||
    !throttleBlock ||
    !throttleGetMatch ||
    !setMainStmt ||
    !setMainClosedBlock ||
    !setMainCleanupMatch ||
    !registerIfBlock ||
    !voiceGetMatch ||
    !voiceForwardMatch
  ) {
    return {
      status: "drift",
      reason: "Could not uniquely locate PreviewManager single-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  const noneFn = refMatch.match[2];
  const getFn = throttleGetMatch.match[1];
  const setFn = setMainStmt.match[1];
  const allFn = setMainCleanupMatch.match[1];
  const ignoreFn = setMainCleanupMatch.match[2];
  const voiceGetFn = voiceForwardMatch.match[1];
  const voiceIgnoreFn = voiceForwardMatch.match[2];

  let setMainEnd = setMainClosedBlock.end;
  if (source[setMainEnd] === ")") setMainEnd += 1;
  if (source[setMainEnd] === ";") setMainEnd += 1;

  const updated = applySpanEdits(source, [
    {
      start: refMatch.end,
      end: refMatch.end,
      replacement: `\n\t${marker}\n\tconst mainWindows = /* @__PURE__ */ new Set();`,
    },
    {
      start: throttleBlock.bodyStart,
      end: throttleBlock.bodyEnd,
      replacement:
        `\n\t\tfor (const win of mainWindows) {\n` +
        `\t\t\tif (!win.isDestroyed()) yield* setWindowBackgroundThrottling(win, enabled);\n` +
        `\t\t}\n` +
        `\t\tif (mainWindows.size === 0) {\n` +
        `\t\t\tconst mainWindow = yield* ${getFn}(mainWindowRef);\n` +
        `\t\t\tif (isSome(mainWindow)) yield* setWindowBackgroundThrottling(mainWindow.value, enabled);\n` +
        `\t\t}\n\t`,
    },
    {
      start: setMainStmt.start,
      end: setMainEnd,
      replacement:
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
    },
    {
      start: registerIfBlock.start,
      end: registerIfBlock.end,
      replacement:
        `const __t3HasHostWindow = mainWindows.size > 0 ? [...mainWindows].some((candidate) => !candidate.isDestroyed() && candidate.webContents === wc?.hostWebContents) : isNone(mainWindow) || wc?.hostWebContents === mainWindow.value.webContents;\n` +
        `\t\tif (!wc || wc.isDestroyed() || wc.getType() !== "webview" || !__t3HasHostWindow)`,
    },
    {
      start: voiceForwardMatch.start,
      end: voiceForwardMatch.end,
      replacement:
        `const __t3HostWindow = wc.hostWebContents ? electron.BrowserWindow.fromWebContents(wc.hostWebContents) : null;\n` +
        `\t\t\t\t\tconst window = __t3HostWindow && !__t3HostWindow.isDestroyed() ? some(__t3HostWindow) : yield* ${voiceGetFn}(mainWindowRef);\n` +
        `\t\t\t\t\tif (isNone(window) || window.value.isDestroyed()) return;\n` +
        `\t\t\t\t\tyield* attempt({\n` +
        `\t\t\t\t\t\toperation: "annotationVoice.forward",\n` +
        `\t\t\t\t\t\ttabId\n` +
        `\t\t\t\t\t}, () => window.value.webContents.send(PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL, tabId, decoded.value)).pipe(${voiceIgnoreFn});`,
    },
  ]);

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

  const mod = sliceModule(source, "src/ipc/methods/window.ts");

  const pasteBlock = findUniqueBlock(
    mod.text,
    /fn\("desktop\.ipc\.window\.pasteAsText"\)\s*\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const pasteGuard = pasteBlock
    ? findUniqueMatch(
        pasteBlock.body,
        /const window = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| window\.value\.isDestroyed\(\) \|\| window\.value\.webContents\.id !== event\.sender\.id\) return;/,
        pasteBlock.bodyStart,
      )
    : null;

  const revealBlock = findUniqueBlock(
    mod.text,
    /fn\("desktop\.ipc\.window\.revealWindow"\)\s*\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const revealGuard = revealBlock
    ? findUniqueMatch(
        revealBlock.body,
        /const window = yield\* electronWindow\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| (?:window\.value\.isDestroyed\(\) \|\| )?window\.value\.webContents\.id !== event\.sender\.id\) return;\s*yield\* electronWindow\.reveal\(window\.value\);/,
        revealBlock.bodyStart,
      )
    : null;

  const fsBlock = findUniqueBlock(
    mod.text,
    /fn\("desktop\.ipc\.window\.syncHtmlFullscreen"\)\s*\(/,
    { baseOffset: mod.start, maxGap: 160 },
  );
  const fsGuard = fsBlock
    ? findUniqueMatch(
        fsBlock.body,
        /const main = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(main\) \|\| main\.value\.isDestroyed\(\) \|\| main\.value\.webContents\.id !== event\.sender\.id\) return;\s*const window = main\.value;/,
        fsBlock.bodyStart,
      )
    : null;

  if (!pasteGuard || !revealGuard || !fsGuard) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window IPC handlers (pasteAsText/revealWindow/syncHtmlFullscreen) in dist-electron/main.cjs",
      content: source,
    };
  }

  const edits = [
    {
      start: pasteGuard.start,
      end: pasteGuard.end,
      replacement:
        `${marker}\n` +
        `\t\tconst __t3SenderWindow = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
        `\t\tif (!__t3SenderWindow || __t3SenderWindow.isDestroyed() || __t3SenderWindow.webContents.id !== event.sender.id) return;\n` +
        `\t\tconst window = some(__t3SenderWindow);`,
    },
    {
      start: revealGuard.start,
      end: revealGuard.end,
      replacement:
        `const window = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
        `\t\tif (!window || window.isDestroyed() || window.webContents.id !== event.sender.id) return;\n` +
        `\t\tyield* electronWindow.reveal(window);`,
    },
    {
      start: fsGuard.start,
      end: fsGuard.end,
      replacement:
        `const window = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
        `\t\tif (!window || window.isDestroyed() || window.webContents.id !== event.sender.id) return;`,
    },
  ];

  // When readMedia is present (0.1.16+), patch it so non-focused windows can fetch
  // CORS/credentialed media instead of silently returning null on focus races.
  const hasReadMedia = /fn\("desktop\.ipc\.window\.readMedia"\)/.test(mod.text);
  if (hasReadMedia) {
    const readMediaBlock = findUniqueBlock(
      mod.text,
      /fn\("desktop\.ipc\.window\.readMedia"\)\s*\(/,
      { baseOffset: mod.start, maxGap: 160 },
    );
    const readMediaGuard = readMediaBlock
      ? findUniqueMatch(
          readMediaBlock.body,
          /const window = yield\* \(yield\* ElectronWindow\)\.main;\s*if \(event === void 0 \|\| isNone\(window\) \|\| (?:window\.value\.isDestroyed\(\) \|\| )?window\.value\.webContents\.id !== event\.sender\.id(?=\s*\|\|)/,
          readMediaBlock.bodyStart,
        )
      : null;

    if (!readMediaGuard) {
      return {
        status: "drift",
        reason: "Could not uniquely locate desktop.ipc.window.readMedia main-window guard in dist-electron/main.cjs",
        content: source,
      };
    }

    edits.push({
      start: readMediaGuard.start,
      end: readMediaGuard.end,
      replacement:
        `const __t3SenderWindow = event === void 0 ? null : electron.BrowserWindow.fromWebContents(event.sender);\n` +
        `\t\tconst window = __t3SenderWindow && !__t3SenderWindow.isDestroyed() ? some(__t3SenderWindow) : null;\n` +
        `\t\tif (!__t3SenderWindow || __t3SenderWindow.isDestroyed() || __t3SenderWindow.webContents.id !== event.sender.id`,
    });
  }

  return { status: "applied", content: applySpanEdits(source, edits) };
}

export function applyDesktopWindowMultiPatch(source) {
  const marker = "/* t3code-new-window:desktop-window-multi */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const dwMod = sliceModule(source, "src/window/DesktopWindow.ts");
  const rhMod = sliceModule(source, "src/window/RemoteRequestHeaders.ts");

  const headerMatch = findUniqueMatch(
    dwMod.text,
    /const pendingMainReveals = \/\* @__PURE__ \*\/ new WeakMap\(\);/,
    dwMod.start,
  );
  const currentMainMatch = findUniqueMatch(
    dwMod.text,
    /const currentMainWindow = electronWindow\.currentMainOrFirst\.pipe\((flatMap(?:\$\d+)?)\(withoutSplash\)\);/,
    dwMod.start,
  );
  const createWindowBlock = findUniqueBlock(
    dwMod.text,
    /const createWindow = fn\("desktop\.window\.createWindow"\)\(function\* /,
    { baseOffset: dwMod.start, maxGap: 160 },
  );
  const createSignatureMatch = createWindowBlock
    ? findUniqueMatch(
        dwMod.text,
        /(const createWindow = fn\("desktop\.window\.createWindow"\)\(function\* )\(\)(\s*\{)/,
        dwMod.start,
      )
    : null;
  const createBoundsQuitMatch = createWindowBlock
    ? findUniqueMatch(
        createWindowBlock.body,
        /if \(yield\* (get(?:\$\d+)?)\(desktopState\.quitting\)\) return (none(?:\$\d+)?)\(\);\s*(?=const window = yield\* electronWindow\.create\(\{)/,
        createWindowBlock.bodyStart,
      )
    : null;
  const createSpreadBoundsMatch = createWindowBlock
    ? findUniqueMatch(
        createWindowBlock.body,
        /(const window = yield\* electronWindow\.create\(\{\s*)(\.\.\.initialBounds,)/,
        createWindowBlock.bodyStart,
      )
    : null;
  const closedCallBlock = createWindowBlock
    ? findUniqueBlock(createWindowBlock.body, /window\.on\("closed",\s*\(\)\s*=>\s*\{/, {
        baseOffset: createWindowBlock.bodyStart,
        maxGap: 20,
      })
    : null;
  const createMainMatch = findUniqueBlock(
    dwMod.text,
    /const createMain = gen\(function\* \(\)/,
    { baseOffset: dwMod.start, maxGap: 20 },
  );
  const createMainPipeMatch = createMainMatch
    ? findUniqueMatch(
        source.slice(createMainMatch.end, createMainMatch.end + 120),
        /^\)\s*\.pipe\((withSpan(?:\$\d+)?)\("desktop\.window\.createMain"\)\);/,
        createMainMatch.end,
      )
    : null;
  const returnMatch = findUniqueMatch(
    dwMod.text,
    /return DesktopWindow\.of\(\{\s*createMain: createMain\.pipe\((flatMap(?:\$\d+)?)\(requireWindow\)\),/,
    dwMod.start,
  );
  const zoomMainBlock = findUniqueBlock(
    dwMod.text,
    /zoomMain:\s*fn\("desktop\.window\.zoomMain"\)\s*\(/,
    { baseOffset: dwMod.start, maxGap: 160 },
  );
  const zoomMainRefMatch = zoomMainBlock
    ? findUniqueMatch(
        zoomMainBlock.body,
        /(const window = yield\* )electronWindow\.main(;)/,
        zoomMainBlock.bodyStart,
      )
    : null;
  const runCmdBlock = findUniqueBlock(
    dwMod.text,
    /runMainContentsCommand:\s*fn\("desktop\.window\.runMainContentsCommand"\)\s*\(/,
    { baseOffset: dwMod.start, maxGap: 160 },
  );
  const runCmdRefMatch = runCmdBlock
    ? findUniqueMatch(
        runCmdBlock.body,
        /(const window = yield\* )electronWindow\.main(;)/,
        runCmdBlock.bodyStart,
      )
    : null;

  if (
    !headerMatch ||
    !currentMainMatch ||
    !createWindowBlock ||
    !createSignatureMatch ||
    !createBoundsQuitMatch ||
    !createSpreadBoundsMatch ||
    !closedCallBlock ||
    !createMainPipeMatch ||
    !returnMatch ||
    !zoomMainRefMatch ||
    !runCmdRefMatch
  ) {
    return {
      status: "drift",
      reason: "Could not uniquely locate DesktopWindow multi-window hooks in dist-electron/main.cjs",
      content: source,
    };
  }

  const flatMapFn = currentMainMatch.match[1];
  const getFn = createBoundsQuitMatch.match[1];
  const noneFn = createBoundsQuitMatch.match[2];
  const withSpanFn = createMainPipeMatch.match[1];
  const hasCloseThreadPopouts = /\bcloseThreadPopouts\(\);/.test(closedCallBlock.body);
  const hasRemoteHeaderOwner = /\bremoteRequestHeaderOwner === window\b/.test(closedCallBlock.body);

  const edits = [];

  if (hasRemoteHeaderOwner) {
    const stripFnBlock = findUniqueBlock(
      rhMod.text,
      /function stripDesktopOriginHeaders\s*\([^)]*\)/,
      { baseOffset: rhMod.start, maxGap: 40 },
    );
    const stripCheckMatch = stripFnBlock
      ? findUniqueMatch(
          stripFnBlock.body,
          /if \(details\.webContentsId !== policy\.mainWebContentsId\) return void 0;/,
          stripFnBlock.bodyStart,
        )
      : null;
    const installHeadersMatch = findUniqueMatch(
      createWindowBlock.body,
      /(const detachRemoteRequestHeaders = installMainWindowRemoteRequestHeaderPolicy\(window\.webContents\.session, \{\s*desktopOrigin: [^,]+,\s*)(mainWebContentsId: window\.webContents\.id,)/,
      createWindowBlock.bodyStart,
    );

    if (!stripCheckMatch || !installHeadersMatch) {
      return {
        status: "drift",
        reason: "Could not uniquely locate remote request header policy hooks in dist-electron/main.cjs",
        content: source,
      };
    }

    edits.push(
      {
        start: stripCheckMatch.start,
        end: stripCheckMatch.end,
        replacement:
          "if (policy.mainWebContentsIds ? !policy.mainWebContentsIds.has(details.webContentsId) : details.webContentsId !== policy.mainWebContentsId) return void 0;",
      },
      {
        start: installHeadersMatch.end,
        end: installHeadersMatch.end,
        replacement: "\n\t\t\tmainWebContentsIds: appWindowWebContentsIds,",
      },
    );
  }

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

  let closedEnd = closedCallBlock.end;
  if (source[closedEnd] === ")") closedEnd += 1;
  if (source[closedEnd] === ";") closedEnd += 1;

  const spreadStart = createSpreadBoundsMatch.start + createSpreadBoundsMatch.match[1].length;

  edits.push(
    {
      start: headerMatch.end,
      end: headerMatch.end,
      replacement:
        `\n\t${marker}\n` +
        `\tconst appWindows = /* @__PURE__ */ new Set();\n` +
        `\tconst appWindowWebContentsIds = /* @__PURE__ */ new Set();`,
    },
    {
      start: currentMainMatch.end,
      end: currentMainMatch.end,
      replacement: `\n\tconst __t3FocusedMainWindow = electronWindow.focusedMainOrFirst.pipe(${flatMapFn}(withoutSplash));`,
    },
    {
      start: createSignatureMatch.start,
      end: createSignatureMatch.end,
      replacement: `${createSignatureMatch.match[1]}(createOptions = {})${createSignatureMatch.match[2]}`,
    },
    {
      start: spreadStart,
      end: createSpreadBoundsMatch.end,
      replacement:
        `...(() => {\n` +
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
    },
    {
      start: closedCallBlock.start,
      end: closedEnd,
      replacement:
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
        (hasCloseThreadPopouts ? `\t\t\tif (appWindows.size === 0) closeThreadPopouts();\n` : "") +
        `\t\t\tif (!backendHasStarted && appWindows.size === 0) mainClosedDuringStartup = true;\n` +
        `\t\t\tclearDevelopmentLoadRetry();\n` +
        `\t\t\tclearBoundsPersist();\n` +
        remoteHeaderCloseBlock +
        `\t\t\trunPromise(electronWindow.clearMain(some(window)));\n` +
        `\t\t});`,
    },
    {
      start: createMainPipeMatch.end,
      end: createMainPipeMatch.end,
      replacement:
        `\n\tconst openNewWindow = gen(function* () {\n` +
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
    },
    {
      start: returnMatch.end,
      end: returnMatch.end,
      replacement: `\n\t\topenNewWindow: openNewWindow.pipe(asVoid),`,
    },
    {
      start: zoomMainRefMatch.start,
      end: zoomMainRefMatch.end,
      replacement: `${zoomMainRefMatch.match[1]}__t3FocusedMainWindow${zoomMainRefMatch.match[2]}`,
    },
    {
      start: runCmdRefMatch.start,
      end: runCmdRefMatch.end,
      replacement: `${runCmdRefMatch.match[1]}__t3FocusedMainWindow${runCmdRefMatch.match[2]}`,
    },
  );

  return { status: "applied", content: applySpanEdits(source, edits) };
}

export function applySecondInstancePatch(source) {
  const marker = "/* t3code-new-window:second-instance */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const mod = sliceModule(source, "src/app/DesktopClerk.ts");
  const handlerBlock = findUniqueBlock(mod.text, /handleSecondInstance\s*=\s*\(/, {
    baseOffset: mod.start,
    maxGap: 256,
    predicate: (b) => b.body.includes("electronWindow.currentMainOrFirst"),
  });
  if (!handlerBlock) {
    return {
      status: "drift",
      reason: "Could not uniquely locate handleSecondInstance in DesktopClerk.configure",
      content: source,
    };
  }

  const argvMatch = /handleSecondInstance\s*=\s*\(\s*([A-Za-z_$][\w$]*)/.exec(handlerBlock.header);
  if (!argvMatch) {
    return {
      status: "drift",
      reason: "Could not extract argv parameter name from handleSecondInstance",
      content: source,
    };
  }

  const revealBlock = findUniqueBlock(
    handlerBlock.body,
    /runPromise\(\s*gen\(function\*\s*\(\)\s*\{/,
    {
      baseOffset: handlerBlock.bodyStart,
      maxGap: 20,
      predicate: (b) =>
        b.body.includes("electronWindow.currentMainOrFirst") &&
        b.body.includes("electronWindow.reveal("),
    },
  );
  if (!revealBlock) {
    return {
      status: "drift",
      reason: "Could not uniquely locate mainWindow reveal fallback in handleSecondInstance",
      content: source,
    };
  }

  const catchCauseFn = resolveCatchCauseSymbol(source, mod.text);
  const logWarningFn = resolveLogWarningSymbol(source, mod.text);
  if (!catchCauseFn || !logWarningFn) {
    return {
      status: "drift",
      reason: `Could not resolve Effect helper symbols for second-instance (catchCause=${catchCauseFn}, logWarning=${logWarningFn})`,
      content: source,
    };
  }

  const argvName = argvMatch[1];
  const injection =
    `${marker}` +
    `if (${argvName}?.some((value) => value === "--new-window" || value === "--t3code-new-window")) {\n` +
    `\t\t\t\trunPromise(gen(function* () {\n` +
    `\t\t\t\t\tyield* (yield* DesktopWindow).openNewWindow;\n` +
    `\t\t\t\t}).pipe(${catchCauseFn}((cause) => ${logWarningFn}("Could not open new window", cause))));\n` +
    `\t\t\t\treturn;\n` +
    `\t\t\t}\n\t\t\t`;

  const updated = applySpanEdits(source, [
    { start: revealBlock.start, end: revealBlock.start, replacement: injection },
  ]);
  return { status: "applied", content: updated };
}

export function applyAppMenuNewWindowPatch(source, options = {}) {
  const accelerator = options.shortcutAccelerator ?? DEFAULT_SHORTCUT_ACCELERATOR;
  const marker = "/* t3code-new-window:app-menu */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const mod = sliceModule(source, "src/window/DesktopApplicationMenu.ts");
  const clickMatch = findUniqueMatch(
    mod.text,
    /const settingsClick = \(\) => \{\s*runMenuEffect\("open-settings", dispatchMenuAction\("open-settings"\)\);\s*\};/,
    mod.start,
  );

  const fileLabelRe = new RegExp(`^\\s*label:\\s*${localizedLabelPattern("File")}`, "m");
  const fileMenuBlock = findUniqueBlock(mod.text, /template\.push\(\s*\{/, {
    baseOffset: mod.start,
    maxGap: 20,
    predicate: (b) => fileLabelRe.test(b.body),
  });
  const submenuBlock = fileMenuBlock
    ? findUniqueBlock(fileMenuBlock.body, /submenu:\s*\[/, {
        openChar: "[",
        closeChar: "]",
        baseOffset: fileMenuBlock.bodyStart,
        maxGap: 20,
      })
    : null;

  if (!clickMatch || !fileMenuBlock || !submenuBlock) {
    return {
      status: "drift",
      reason: "Could not uniquely locate File menu template in DesktopApplicationMenu",
      content: source,
    };
  }

  const elements = splitTopLevelArrayElements(
    source,
    submenuBlock.openIndex,
    submenuBlock.closeIndex,
  );
  const lastElem = elements.at(-1);
  const ternary = lastElem ? splitTopLevelTernary(lastElem.text) : null;
  const closeLabelRe = new RegExp(`label:\\s*${localizedLabelPattern("Close Window")}`);
  if (
    !lastElem ||
    !ternary ||
    !closeLabelRe.test(ternary.consequent) ||
    !/role:\s*"quit"/.test(ternary.alternate)
  ) {
    return {
      status: "drift",
      reason: "Could not uniquely locate Close Window / Quit ternary in File menu submenu",
      content: source,
    };
  }

  const newWindowHandler =
    `\n\t\t${marker}\n` +
    `\t\tconst newWindowClick = () => {\n` +
    `\t\t\trunMenuEffect("new-window", gen(function* () {\n` +
    `\t\t\t\tyield* (yield* DesktopWindow).openNewWindow;\n` +
    `\t\t\t}));\n` +
    `\t\t};`;

  const accelPart = accelerator ? `accelerator: ${JSON.stringify(accelerator)}, ` : "";
  const newWindowItem = `{ label: "New Window", ${accelPart}click: newWindowClick }, `;
  const closeAndQuitItems =
    `${ternary.consequent},\n` +
    `\t\t\t\t...(${ternary.condition} ? [] : [${ternary.alternate}])`;

  const edits = [
    { start: clickMatch.end, end: clickMatch.end, replacement: newWindowHandler },
  ];

  if (elements.length === 1) {
    edits.push({
      start: lastElem.start,
      end: lastElem.end,
      replacement: `${newWindowItem}${closeAndQuitItems}`,
    });
  } else {
    edits.push(
      { start: elements[0].start, end: elements[0].start, replacement: newWindowItem },
      { start: lastElem.start, end: lastElem.end, replacement: closeAndQuitItems },
    );
  }

  return { status: "applied", content: applySpanEdits(source, edits) };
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

  const mod = sliceModule(source, "src/window/DesktopWindow.ts");
  const candidateBlocks = findBlocks(
    mod.text,
    /window\.webContents\.on\(\s*"before-input-event"\s*,\s*\(([A-Za-z_$][\w$]*),\s*([A-Za-z_$][\w$]*)\)\s*=>\s*\{/,
    { baseOffset: mod.start, maxGap: 20 },
  ).filter((b) => /\bquitShortcutHandler\s*\(/.test(b.body));
  const beforeInputBlock = candidateBlocks.length === 1 ? candidateBlocks[0] : null;
  if (!beforeInputBlock) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window before-input-event handler in DesktopWindow",
      content: source,
    };
  }

  const eventVar = beforeInputBlock.match[1];
  const inputVar = beforeInputBlock.match[2];
  const quitStmt = findUniqueMatch(
    beforeInputBlock.body,
    new RegExp(
      `quitShortcutHandler\\(\\s*${escapeRegExp(eventVar)}\\s*,\\s*${escapeRegExp(inputVar)}\\s*\\)\\s*;`,
    ),
    beforeInputBlock.bodyStart,
  );
  if (!quitStmt) {
    return {
      status: "drift",
      reason: "Could not uniquely locate quitShortcutHandler call in before-input-event handler",
      content: source,
    };
  }

  const catchCauseFn = resolveCatchCauseSymbol(source, mod.text);
  if (!catchCauseFn) {
    return {
      status: "drift",
      reason: "Could not resolve Effect catchCause symbol for window-shortcut-new-window",
      content: source,
    };
  }

  const injected =
    ` ${marker}\n` +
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

  const updated = applySpanEdits(source, [
    { start: quitStmt.end, end: quitStmt.end, replacement: injected },
  ]);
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
