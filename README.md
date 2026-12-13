# t3-code-new-window

Nix flake wrapping [`rodeyseijkens/t3code-nix`](https://github.com/rodeyseijkens/t3code-nix)'s `t3code` (and `t3code-nightly`) AppImage packages to add multi-window support in the same running T3 Code session:

- **Desktop launcher action:** `New Window` (`[Desktop Action new-window]` in `t3code.desktop`, invoking `t3code --t3code-new-window`).
- **Shortcut & menu items:** `Ctrl+Alt+N` (`CmdOrCtrl+Alt+N`) intercepted in Electron's `before-input-event` (ahead of the web client's `mod+alt+n` handler), plus **File → New Window** and **File → Close Window**.
- **No injected web UI chrome:** leaves the React renderer DOM untouched.

## Usage

### Run directly

```bash
nix run github:Daniel-42-z/t3-code-new-window
nix run github:Daniel-42-z/t3-code-new-window#t3code-nightly
```

### Flake input

```nix
{
  inputs = {
    t3code-nix.url = "github:rodeyseijkens/t3code-nix";
    t3code-new-window = {
      url = "github:Daniel-42-z/t3-code-new-window";
      inputs.t3code-nix.follows = "t3code-nix";
    };
  };
}
```

Then install `inputs.t3code-new-window.packages.${system}.t3code` (or `t3code-nightly`), or import `inputs.t3code-new-window.nixosModules.default` on NixOS.

### Customizing options

Use `overlays.default` and `pkgs.t3codeNewWindowLib.patchT3code` (or `patchT3codeNightly` / `patchDesktop`) to customize:

- `enableDesktopAction` (default: `true`)
- `enableShortcut` (default: `true`)
- `shortcutAccelerator` (default: `"CmdOrCtrl+Alt+N"`)
- `strictPatches` (default: `false`)

## Verification

```bash
nix flake check
nix build .#t3code
```
