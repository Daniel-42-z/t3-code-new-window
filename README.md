# T3 Code Desktop Linux — New Window

Declarative Nix flake layered on top of `nixpkgs`'s `t3code` package that adds **New Window** support (opening a fresh window in the **same running T3 Code session**) on Linux:

- **Desktop launcher action**: `[Desktop Action new-window]` in `t3code.desktop` (`t3code-desktop --t3code-new-window`), handled in `DesktopClerk`'s `second-instance` listener.
- **Shortcut key & File menu**: **File → New Window** (`Ctrl+Alt+N` / `CmdOrCtrl+Alt+N`) and **File → Close Window** so individual windows can be opened and closed independently.
- **Multi-window main-process support**: Updates `ElectronWindow`, `DesktopWindow`, `PreviewManager`, and window-scoped IPC handlers (`pasteAsText`, `revealWindow`, `syncHtmlFullscreen`, zoom/reload/DevTools) so multiple windows share the same local backend cleanly.

Patching is fast (no upstream `pnpm` rebuild; patches `dist-electron/main.cjs` via `lndir` + `makeBinaryWrapper`) and drift-safe: each patch emits a status in `share/t3code-new-window/patch-report.json`, and `[Desktop Action new-window]` is automatically omitted if an upstream update drifts.

## Usage in NixOS / Home Manager

Add this flake as an input in your `flake.nix`:

```nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    t3-code-new-window.url = "github:Daniel-42-z/t3-code-new-window";
  };
}
```

### Option 1: Direct package

```nix
environment.systemPackages = [
  inputs.t3-code-new-window.packages.${pkgs.stdenv.hostPlatform.system}.default
];
```

### Option 2: Overlay

```nix
nixpkgs.overlays = [ inputs.t3-code-new-window.overlays.default ];
# Then use pkgs.t3code
```

### Customizing patch options

Using the overlay's `pkgs.t3codeNewWindowLib`:

```nix
(pkgs.t3codeNewWindowLib.patchPackage {
  strictPatches = true; # fail build if upstream drifts
  enableDesktopAction = true;
  enableShortcut = true;
  shortcutAccelerator = "CmdOrCtrl+Alt+N";
  t3codeArgs = {
    enableClaude = true;
  };
})
```

## Development & Verification

```bash
nix flake check
nix build .#t3code
```
