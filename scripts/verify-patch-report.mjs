import fs from "node:fs";
import path from "node:path";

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

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  let strict = false;
  let reportPath = "";
  let desktopPath = "";
  let appDir = "";

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--strict") strict = true;
    else if (arg === "--desktop") desktopPath = args[++i] ?? "";
    else if (arg === "--app-dir") appDir = args[++i] ?? "";
    else if (!reportPath) reportPath = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }

  if (!reportPath) {
    console.error(
      "Usage: verify-patch-report.mjs [--strict] [--desktop <path>] [--app-dir <path>] <patch-report.json>",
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
      ],
    });
    if (desktopPath) {
      verifyDesktopFile(fs.readFileSync(desktopPath, "utf8"));
    }
    if (appDir) {
      verifyRuntimeEntrypoint(appDir);
    }
    console.log(
      `Verified patch report (appVersion=${summary.appVersion}, applied=${summary.appliedCount}, drifted=${summary.driftedCount})`,
    );
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}
