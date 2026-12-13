import fs from "node:fs";
import path from "node:path";
import {
  computeAsarIntegrity,
  findAsarEntry,
  listAsarEntries,
  normalizeAsarPath,
  readAsarFile,
  readAsarHeader,
} from "./asar-utils.mjs";

const APPLIED_STATUSES = new Set(["applied", "already-applied"]);

export function verifyPatchReport(report, { strict = false, expectedIds } = {}) {
  if (!report || typeof report !== "object" || report.schemaVersion !== 1) {
    throw new Error("Invalid patch-report.json schemaVersion");
  }
  if (!Array.isArray(report.patches) || report.patches.length === 0) {
    throw new Error("patch-report.json contains no patch entries");
  }

  const byId = new Map(report.patches.map((entry) => [entry.id, entry]));
  if (expectedIds) {
    for (const id of expectedIds) {
      if (!byId.has(id)) {
        throw new Error(`Missing expected patch entry: ${id}`);
      }
    }
  }

  const drifted = report.patches.filter((entry) => entry.status === "drift");
  if (strict && drifted.length > 0) {
    throw new Error(
      `Drifted patches in strict mode: ${drifted.map((entry) => entry.id).join(", ")}`,
    );
  }

  const active = report.patches.filter((entry) => APPLIED_STATUSES.has(entry.status));
  return {
    appVersion: report.appVersion,
    appliedCount: active.length,
    driftedCount: drifted.length,
  };
}

export function verifyDesktopFile(desktopContent) {
  const hasActionList = /^Actions=.*new-window;/m.test(desktopContent);
  const hasActionGroup = /^\[Desktop Action new-window\]$/m.test(desktopContent);
  const hasExecFlag = /^Exec=.*--t3code-new-window\b/m.test(desktopContent);
  if (!hasActionList || !hasActionGroup || !hasExecFlag) {
    throw new Error(
      `Desktop file is missing new-window action (Actions=${hasActionList}, Group=${hasActionGroup}, Exec=${hasExecFlag})`,
    );
  }
}

export function verifyRuntimeEntrypoint(appDir) {
  const pkgDir = fs.existsSync(path.join(appDir, "package.json"))
    ? appDir
    : path.resolve(appDir, "..", "..");
  const pkgPath = path.join(pkgDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const entryRel = typeof pkg.main === "string" && pkg.main.length > 0 ? pkg.main : "dist-electron/main.cjs";
  const realEntry = fs.realpathSync(path.join(pkgDir, entryRel));
  const expectedMain = fs.realpathSync(path.join(appDir, "dist-electron/main.cjs"));
  const resolvedMain = fs.realpathSync(path.join(path.dirname(realEntry), "main.cjs"));
  if (resolvedMain !== expectedMain) {
    throw new Error(
      `Runtime entrypoint ${entryRel} (${realEntry}) resolves ./main.cjs to ${resolvedMain} instead of patched ${expectedMain}`,
    );
  }
  const mainContent = fs.readFileSync(resolvedMain, "utf8");
  if (!mainContent.includes("t3code-new-window:")) {
    throw new Error(`Patched marker missing in runtime main.cjs at ${resolvedMain}`);
  }
}

function assertInsideDir(realDir, targetPath, label) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Missing ${label} at ${targetPath}`);
  }
  const realTarget = fs.realpathSync(targetPath);
  if (realTarget !== realDir && !realTarget.startsWith(`${realDir}${path.sep}`)) {
    throw new Error(
      `${label} (${targetPath}) resolves outside ${realDir} to ${realTarget}; Electron would load unpatched resources`,
    );
  }
  return realTarget;
}

export function verifyAppImageRuntime(appImageDir, { originalAsarPath } = {}) {
  const realDir = fs.realpathSync(appImageDir);
  const appRunPath = path.join(appImageDir, "AppRun");
  assertInsideDir(realDir, appRunPath, "AppRun");

  const appRunText = fs.readFileSync(appRunPath, "utf8");
  const binMatch = /^BIN="\$APPDIR\/([^"]+)"$/m.exec(appRunText);
  const appBin = binMatch?.[1] || "t3code";

  const electronBin = path.join(appImageDir, appBin);
  const realBin = assertInsideDir(realDir, electronBin, appBin);

  const expectedAsarPath = path.join(appImageDir, "resources", "app.asar");
  if (!fs.existsSync(expectedAsarPath)) {
    throw new Error(`Missing patched app.asar at ${expectedAsarPath}`);
  }
  const resolvedAsar = path.join(path.dirname(realBin), "resources", "app.asar");
  if (!fs.existsSync(resolvedAsar)) {
    throw new Error(`Electron binary ${realBin} has no sibling resources/app.asar at ${resolvedAsar}`);
  }

  const realResolvedAsar = fs.realpathSync(resolvedAsar);
  const realExpectedAsar = fs.realpathSync(expectedAsarPath);
  if (realResolvedAsar !== realExpectedAsar) {
    throw new Error(
      `Electron binary ${realBin} resolves resources/app.asar to ${realResolvedAsar} instead of ${realExpectedAsar}`,
    );
  }

  if (originalAsarPath) {
    const realOriginalAsar = fs.realpathSync(originalAsarPath);
    if (realResolvedAsar === realOriginalAsar) {
      throw new Error(`Resolved app.asar (${realResolvedAsar}) points to unpatched original ASAR`);
    }
  }

  const parsed = readAsarHeader(realResolvedAsar);
  const pkgBuf = readAsarFile(realResolvedAsar, "package.json", parsed);
  const pkg = pkgBuf ? JSON.parse(pkgBuf.toString("utf8")) : null;
  const entryRel =
    typeof pkg?.main === "string" && pkg.main.length > 0
      ? normalizeAsarPath(pkg.main)
      : "apps/desktop/dist-electron/main.cjs";
  const dirRel = path.posix.dirname(entryRel);
  const mainRel = normalizeAsarPath(dirRel === "." ? "main.cjs" : path.posix.join(dirRel, "main.cjs"));

  const mainEntry = findAsarEntry(parsed.header, mainRel);
  const mainBuf = readAsarFile(realResolvedAsar, mainRel, parsed);
  if (!mainEntry || !mainBuf) {
    throw new Error(`Missing ${mainRel} inside patched ASAR ${realResolvedAsar}`);
  }
  if (!mainBuf.toString("utf8").includes("t3code-new-window:")) {
    throw new Error(`Patched marker missing in ${mainRel} inside ${realResolvedAsar}`);
  }

  if (mainEntry.integrity) {
    const actualIntegrity = computeAsarIntegrity(mainBuf, mainEntry.integrity.blockSize);
    if (
      actualIntegrity.hash !== mainEntry.integrity.hash ||
      JSON.stringify(actualIntegrity.blocks) !== JSON.stringify(mainEntry.integrity.blocks)
    ) {
      throw new Error(`Integrity mismatch for ${mainRel} in ${realResolvedAsar}`);
    }
  }

  const patchedEntries = listAsarEntries(parsed.header);
  if (originalAsarPath) {
    const origParsed = readAsarHeader(originalAsarPath);
    const origEntries = listAsarEntries(origParsed.header);
    const patchedUnpackedByPath = new Map(
      patchedEntries.unpacked.map((entry) => [entry.path, entry.isDirectory]),
    );

    for (const origEntry of origEntries.unpacked) {
      if (!patchedUnpackedByPath.has(origEntry.path)) {
        throw new Error(
          `Patched ASAR dropped unpacked entry "${origEntry.path}" present in ${originalAsarPath}`,
        );
      }
      if (patchedUnpackedByPath.get(origEntry.path) !== origEntry.isDirectory) {
        throw new Error(`Patched ASAR changed unpacked entry kind for "${origEntry.path}"`);
      }
    }
  }

  const unpackedRoot = path.join(path.dirname(realResolvedAsar), "app.asar.unpacked");
  for (const entry of patchedEntries.unpacked) {
    if (entry.isDirectory) continue;
    const diskPath = path.join(unpackedRoot, entry.path);
    if (!fs.existsSync(diskPath)) {
      throw new Error(`Missing unpacked ASAR file on disk: ${diskPath}`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  let strict = false;
  let reportPath = "";
  let desktopPath = "";
  let appDir = "";
  let appImageDir = "";
  let originalAsarPath = "";

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--strict") strict = true;
    else if (arg === "--desktop") desktopPath = args[++i] ?? "";
    else if (arg === "--app-dir") appDir = args[++i] ?? "";
    else if (arg === "--appimage-dir") appImageDir = args[++i] ?? "";
    else if (arg === "--original-asar") originalAsarPath = args[++i] ?? "";
    else if (!reportPath) reportPath = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }

  if (!reportPath) {
    console.error(
      "Usage: verify-patch-report.mjs [--strict] [--desktop <path>] [--app-dir <path>] [--appimage-dir <path>] [--original-asar <path>] <patch-report.json>",
    );
    process.exit(1);
  }

  try {
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    const summary = verifyPatchReport(report, {
      strict,
      expectedIds: [
        "electron-window-multi",
        "preview-manager-multi",
        "window-ipc-multi",
        "desktop-window-multi",
        "second-instance",
        "app-menu-new-window",
        "window-shortcut-new-window",
      ],
    });
    if (desktopPath) {
      verifyDesktopFile(fs.readFileSync(desktopPath, "utf8"));
    }
    if (appDir) {
      verifyRuntimeEntrypoint(appDir);
    }
    if (appImageDir) {
      verifyAppImageRuntime(appImageDir, {
        originalAsarPath: originalAsarPath || undefined,
      });
    }
    console.log(
      `Verified patch report (appVersion=${summary.appVersion}, applied=${summary.appliedCount}, drifted=${summary.driftedCount})`,
    );
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}
