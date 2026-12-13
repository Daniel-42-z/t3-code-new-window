import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SHORTCUT_ACCELERATOR, PATCH_DESCRIPTORS } from "./patches/descriptors.mjs";

function parseArgs(argv) {
  const opts = {
    appDir: "",
    reportPath: "",
    enableDesktopAction: true,
    enableShortcut: true,
    shortcutAccelerator: DEFAULT_SHORTCUT_ACCELERATOR,
    strict: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app-dir") {
      opts.appDir = argv[++i] ?? "";
    } else if (arg === "--report") {
      opts.reportPath = argv[++i] ?? "";
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg.startsWith("--enable-desktop-action=")) {
      opts.enableDesktopAction = arg.split("=")[1] === "true";
    } else if (arg.startsWith("--enable-shortcut=")) {
      opts.enableShortcut = arg.split("=")[1] === "true";
    } else if (arg.startsWith("--shortcut-accelerator=")) {
      opts.shortcutAccelerator = arg.slice("--shortcut-accelerator=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.appDir) {
    throw new Error("--app-dir is required");
  }
  return opts;
}

function readAppVersion(appDir) {
  for (const candidate of [
    path.join(appDir, "package.json"),
    path.join(appDir, "..", "..", "package.json"),
  ]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (typeof pkg.version === "string") return pkg.version;
    } catch {
      // try next candidate
    }
  }
  return "unknown";
}

export function patchDesktopAppDir(opts) {
  const flags = {
    enableMultiWindow: opts.enableDesktopAction || opts.enableShortcut,
    enableDesktopAction: opts.enableDesktopAction,
    enableShortcut: opts.enableShortcut,
  };

  const results = [];
  const modifiedFiles = new Set();

  for (const descriptor of PATCH_DESCRIPTORS) {
    if (!flags[descriptor.flag]) {
      results.push({
        id: descriptor.id,
        file: descriptor.file,
        status: "disabled",
      });
      continue;
    }

    const targetPath = path.join(opts.appDir, descriptor.file);
    if (!fs.existsSync(targetPath)) {
      const reason = `Target file missing: ${descriptor.file}`;
      console.warn(`WARN: [${descriptor.id}] ${reason}`);
      results.push({
        id: descriptor.id,
        file: descriptor.file,
        status: "drift",
        reason,
      });
      continue;
    }

    const original = fs.readFileSync(targetPath, "utf8");
    const outcome = descriptor.apply(original, {
      shortcutAccelerator: opts.shortcutAccelerator ?? DEFAULT_SHORTCUT_ACCELERATOR,
    });
    if (outcome.status === "applied") {
      fs.writeFileSync(targetPath, outcome.content, "utf8");
      modifiedFiles.add(targetPath);
    } else if (outcome.status === "drift") {
      console.warn(`WARN: [${descriptor.id}] ${outcome.reason}`);
    }

    results.push({
      id: descriptor.id,
      file: descriptor.file,
      status: outcome.status,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    });
  }

  for (const filePath of modifiedFiles) {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
  }

  const report = {
    schemaVersion: 1,
    appVersion: readAppVersion(opts.appDir),
    patches: results,
  };

  if (opts.reportPath) {
    fs.mkdirSync(path.dirname(opts.reportPath), { recursive: true });
    fs.writeFileSync(opts.reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  const drifted = results.filter((entry) => entry.status === "drift");
  if (opts.strict && drifted.length > 0) {
    throw new Error(
      `Strict patch mode failed due to drift in: ${drifted.map((entry) => entry.id).join(", ")}`,
    );
  }

  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    patchDesktopAppDir(opts);
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}
