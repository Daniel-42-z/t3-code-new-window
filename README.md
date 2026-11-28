# t3-code-new-window

Nix flake wrapping [`llm-agents.nix`](https://github.com/numtide/llm-agents.nix)'s `t3code-desktop` package to add multi-window support in the same running T3 Code session:

- **Desktop launcher action:** `New Window` (`[Desktop Action new-window]` in `t3code.desktop`, invoking `t3code-desktop --t3code-new-window`).
- **Shortcut & menu items:** `Ctrl+Alt+N` (`CmdOrCtrl+Alt+N`) intercepted in Electron's `before-input-event` (ahead of the web client's `mod+alt+n` handler), plus **File → New Window** and **File → Close Window**.
- **No injected web UI chrome:** leaves the React renderer DOM untouched.

## Usage

### Run directly

```bash
nix run github:Daniel-42-z/t3-code-new-window
```

### Flake input

```nix
{
  inputs = {
    llm-agents.url = "github:numtide/llm-agents.nix";
    t3code-new-window = {
      url = "github:Daniel-42-z/t3-code-new-window";
      inputs.llm-agents.follows = "llm-agents";
    };
  };
}
```

Then install `inputs.t3code-new-window.packages.${system}.t3code-desktop` (and `inputs.llm-agents.packages.${system}.t3code` or `inputs.t3code-new-window.packages.${system}.t3code` for the `t3` CLI).

### Customizing options

Use `overlays.default` and `pkgs.t3codeNewWindowLib.patchDesktop` (or `patchT3code`) to customize:

- `enableDesktopAction` (default: `true`)
- `enableShortcut` (default: `true`)
- `shortcutAccelerator` (default: `"CmdOrCtrl+Alt+N"`)
- `strictPatches` (default: `false`)

## Verification

```bash
nix flake check
nix build .#t3code-desktop
```
