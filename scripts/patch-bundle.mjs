import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeAsarPath,
  readAsarFile,
  readAsarHeader,
  rewriteAsar,
} from "./asar-utils.mjs";
import { DEFAULT_SHORTCUT_ACCELERATOR, PATCH_DESCRIPTORS } from "./patches/descriptors.mjs";

function parseArgs(argv) {
  const opts = {
    appDir: "",
    asarPath: "",
    asarOut: "",
    appSubpath: "apps/desktop",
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
    } else if (arg === "--asar") {
      opts.asarPath = argv[++i] ?? "";
    } else if (arg === "--asar-out") {
      opts.asarOut = argv[++i] ?? "";
    } else if (arg === "--app-subpath") {
      opts.appSubpath = argv[++i] ?? "";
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

  if (opts.asarPath) {
    if (!opts.asarOut) {
      throw new Error("--asar-out is required when --asar is provided");
    }
    if (opts.appDir) {
      throw new Error("--app-dir and --asar are mutually exclusive");
    }
  } else {
    if (opts.asarOut) {
      throw new Error("--asar is required when --asar-out is provided");
    }
    if (!opts.appDir) {
      throw new Error("--app-dir or --asar is required");
    }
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

function readAsarAppVersion(asarPath, parsed, appSubpath) {
  const candidates = [];
  if (appSubpath) {
    candidates.push(normalizeAsarPath(path.posix.join(appSubpath, "package.json")));
  }
  candidates.push("package.json");

  for (const candidate of candidates) {
    try {
      const buf = readAsarFile(asarPath, candidate, parsed);
      if (!buf) continue;
      const pkg = JSON.parse(buf.toString("utf8"));
      if (typeof pkg.version === "string") return pkg.version;
    } catch {
      // try next candidate
    }
  }
  return "unknown";
}

function applyDescriptorsWithIO(opts, { readFile, writeFile }) {
  const flags = {
    enableMultiWindow: opts.enableDesktopAction || opts.enableShortcut,
    enableDesktopAction: opts.enableDesktopAction,
    enableShortcut: opts.enableShortcut,
  };

  const results = [];

  for (const descriptor of PATCH_DESCRIPTORS) {
    if (!flags[descriptor.flag]) {
      results.push({
        id: descriptor.id,
        file: descriptor.file,
        status: "disabled",
      });
      continue;
    }

    const original = readFile(descriptor.file);
    if (original === null) {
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

    const outcome = descriptor.apply(original, {
      shortcutAccelerator: opts.shortcutAccelerator ?? DEFAULT_SHORTCUT_ACCELERATOR,
    });
    if (outcome.status === "applied") {
      writeFile(descriptor.file, outcome.content);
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

  return results;
}

function finalizeReport(opts, appVersion, results) {
  const report = {
    schemaVersion: 1,
    appVersion,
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

export function patchDesktopAppDir(opts) {
  const modifiedFiles = new Set();

  const results = applyDescriptorsWithIO(opts, {
    readFile: (relFile) => {
      const targetPath = path.join(opts.appDir, relFile);
      return fs.existsSync(targetPath) ? fs.readFileSync(targetPath, "utf8") : null;
    },
    writeFile: (relFile, content) => {
      const targetPath = path.join(opts.appDir, relFile);
      fs.writeFileSync(targetPath, content, "utf8");
      modifiedFiles.add(targetPath);
    },
  });

  for (const filePath of modifiedFiles) {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
  }

  return finalizeReport(opts, readAppVersion(opts.appDir), results);
}

export function patchDesktopAsar(opts) {
  const appSubpath = normalizeAsarPath(opts.appSubpath ?? "apps/desktop");
  const parsed = readAsarHeader(opts.asarPath);
  const inMemoryFiles = new Map();
  const modifiedBuffers = new Map();

  const toArchivePath = (relFile) =>
    normalizeAsarPath(appSubpath ? path.posix.join(appSubpath, relFile) : relFile);

  const results = applyDescriptorsWithIO(opts, {
    readFile: (relFile) => {
      const archivePath = toArchivePath(relFile);
      if (inMemoryFiles.has(archivePath)) {
        return inMemoryFiles.get(archivePath);
      }
      const buf = readAsarFile(opts.asarPath, archivePath, parsed);
      if (buf === null) return null;
      const text = buf.toString("utf8");
      inMemoryFiles.set(archivePath, text);
      return text;
    },
    writeFile: (relFile, content) => {
      const archivePath = toArchivePath(relFile);
      inMemoryFiles.set(archivePath, content);
      modifiedBuffers.set(archivePath, Buffer.from(content, "utf8"));
    },
  });

  if (modifiedBuffers.size > 0) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3code-patch-check-"));
    try {
      let idx = 0;
      for (const [archivePath, buf] of modifiedBuffers.entries()) {
        const tmpFile = path.join(tmpDir, `${idx++}-${path.basename(archivePath)}`);
        fs.writeFileSync(tmpFile, buf);
        execFileSync(process.execPath, ["--check", tmpFile], { stdio: "pipe" });
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  rewriteAsar(opts.asarPath, opts.asarOut, modifiedBuffers);

  return finalizeReport(opts, readAsarAppVersion(opts.asarPath, parsed, appSubpath), results);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.asarPath) {
      patchDesktopAsar(opts);
    } else {
      patchDesktopAppDir(opts);
    }
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}
