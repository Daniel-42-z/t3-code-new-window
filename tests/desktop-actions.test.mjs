import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { hasDesktopNewWindowPatch, renderDesktopActions } from "../scripts/render-desktop-actions.mjs";
import { verifyDesktopFile, verifyPatchReport, verifyRuntimeEntrypoint } from "../scripts/verify-patch-report.mjs";

const DESKTOP_SAMPLE = `[Desktop Entry]
Categories=Development
Comment=Minimal web GUI for coding agents
Exec=t3code-desktop %U
Icon=t3code
Name=T3 Code (Beta)
StartupWMClass=t3code
Terminal=false
Type=Application
Version=1.5
`;

const ALL_PATCH_IDS = [
  "electron-window-multi",
  "preview-manager-multi",
  "window-ipc-multi",
  "desktop-window-multi",
  "second-instance",
  "app-menu-new-window",
  "window-shortcut-new-window",
];

test("renderDesktopActions adds new-window action when required patches are applied", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3code-desktop-test-"));
  try {
    const reportPath = path.join(tmpDir, "patch-report.json");
    fs.writeFileSync(
      reportPath,
      JSON.stringify({
        schemaVersion: 1,
        appVersion: "0.1.8",
        patches: ALL_PATCH_IDS.map((id) => ({
          id,
          file: "dist-electron/main.cjs",
          status: "applied",
        })),
      }),
    );

    assert.equal(hasDesktopNewWindowPatch(reportPath), true);
    const rendered = renderDesktopActions(DESKTOP_SAMPLE, true);
    assert.match(rendered, /^Actions=new-window;$/m);
    assert.match(rendered, /^\[Desktop Action new-window\]$/m);
    assert.match(rendered, /^Exec=t3code-desktop --t3code-new-window$/m);
    verifyDesktopFile(rendered);

    // Idempotent when re-rendered
    assert.equal(renderDesktopActions(rendered, true), rendered);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("renderDesktopActions omits new-window action if any required patch drifted", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3code-desktop-drift-"));
  try {
    const reportPath = path.join(tmpDir, "patch-report.json");
    fs.writeFileSync(
      reportPath,
      JSON.stringify({
        schemaVersion: 1,
        appVersion: "0.1.8",
        patches: ALL_PATCH_IDS.map((id) => ({
          id,
          file: "dist-electron/main.cjs",
          status: id === "preview-manager-multi" ? "drift" : "applied",
        })),
      }),
    );

    assert.equal(hasDesktopNewWindowPatch(reportPath), false);
    const withAction = renderDesktopActions(DESKTOP_SAMPLE, true);
    const stripped = renderDesktopActions(withAction, false);
    assert.equal(stripped, DESKTOP_SAMPLE);
    assert.throws(() => verifyDesktopFile(stripped), /missing new-window action/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("verifyPatchReport enforces strict mode on drift", () => {
  assert.throws(
    () =>
      verifyPatchReport(
        {
          schemaVersion: 1,
          appVersion: "0.1.8",
          patches: [{ id: "second-instance", file: "dist-electron/main.cjs", status: "drift" }],
        },
        { strict: true, expectedIds: ["second-instance"] },
      ),
    /Drifted patches/,
  );

  const summary = verifyPatchReport(
    {
      schemaVersion: 1,
      appVersion: "0.1.8",
      patches: ALL_PATCH_IDS.map((id) => ({
        id,
        file: "dist-electron/main.cjs",
        status: "applied",
      })),
    },
    { strict: true, expectedIds: ALL_PATCH_IDS },
  );
  assert.equal(summary.appliedCount, 7);
  assert.equal(summary.driftedCount, 0);
});

test("verifyRuntimeEntrypoint rejects boot.cjs symlink into unpatched directory", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3code-entrypoint-test-"));
  try {
    const baseDist = path.join(tmpDir, "base", "dist-electron");
    const patchedApp = path.join(tmpDir, "patched");
    const patchedDist = path.join(patchedApp, "dist-electron");
    fs.mkdirSync(baseDist, { recursive: true });
    fs.mkdirSync(patchedDist, { recursive: true });

    fs.writeFileSync(path.join(baseDist, "boot.cjs"), 'require("./main.cjs");\n');
    fs.writeFileSync(path.join(baseDist, "main.cjs"), "// unpatched\n");
    fs.writeFileSync(path.join(patchedApp, "package.json"), JSON.stringify({ main: "dist-electron/boot.cjs" }));
    fs.writeFileSync(path.join(patchedDist, "main.cjs"), "/* t3code-new-window:second-instance */\n");
    fs.symlinkSync(path.join(baseDist, "boot.cjs"), path.join(patchedDist, "boot.cjs"));

    assert.throws(() => verifyRuntimeEntrypoint(patchedApp), /instead of patched/);

    fs.rmSync(path.join(patchedDist, "boot.cjs"));
    fs.writeFileSync(path.join(patchedDist, "boot.cjs"), 'require("./main.cjs");\n');
    verifyRuntimeEntrypoint(patchedApp);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
