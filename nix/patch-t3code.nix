{
  pkgs,
  llmAgentsPackages,
  repoRoot,
}:
let
  lib = pkgs.lib;
  patchScriptsDir = "${repoRoot}/scripts";

  mkPatchFlags =
    {
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    lib.concatStringsSep " " (
      [
        "--enable-desktop-action=${lib.boolToString enableDesktopAction}"
        "--enable-shortcut=${lib.boolToString enableShortcut}"
        "--shortcut-accelerator=${lib.escapeShellArg shortcutAccelerator}"
      ]
      ++ lib.optional strictPatches "--strict"
    );
in
rec {
  patchUnwrappedDesktop =
    {
      baseDesktop ? llmAgentsPackages.t3code.unwrapped.desktop,
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    let
      flags = mkPatchFlags {
        inherit
          enableDesktopAction
          enableShortcut
          shortcutAccelerator
          strictPatches
          ;
      };
    in
    pkgs.stdenvNoCC.mkDerivation {
      pname = "${baseDesktop.pname or "t3code"}-new-window-desktop";
      version = baseDesktop.version or "0";

      dontUnpack = true;
      dontConfigure = true;
      dontBuild = true;
      dontFixup = true;
      preferLocalBuild = true;

      nativeBuildInputs = [
        pkgs.lndir
        pkgs.makeBinaryWrapper
        pkgs.nodejs
      ];

      installPhase = ''
        runHook preInstall

        mkdir -p "$out"
        lndir -silent "${baseDesktop}" "$out"

        appDir="$out/libexec/t3code/apps/desktop"
        mainBundle="$appDir/dist-electron/main.cjs"
        if [ ! -e "$mainBundle" ]; then
          echo "ERROR: expected $mainBundle to exist" >&2
          exit 1
        fi
        for rel in package.json dist-electron/boot.cjs dist-electron/main.cjs; do
          target="$appDir/$rel"
          if [ -L "$target" ]; then
            cp --remove-destination "$(readlink -f "$target")" "$target"
          fi
        done
        chmod u+w "$mainBundle"

        ${pkgs.nodejs}/bin/node ${patchScriptsDir}/patch-bundle.mjs \
          --app-dir "$out/libexec/t3code/apps/desktop" \
          --report "$out/share/t3code-new-window/patch-report.json" \
          ${flags}

        desktopFile="$out/share/applications/t3code.desktop"
        if [ -e "$desktopFile" ]; then
          if [ -L "$desktopFile" ]; then
            cp --remove-destination "$(readlink -f "$desktopFile")" "$desktopFile"
          fi
          chmod u+w "$desktopFile"
          ${pkgs.nodejs}/bin/node ${patchScriptsDir}/render-desktop-actions.mjs \
            --report "$out/share/t3code-new-window/patch-report.json" \
            --input "$desktopFile" \
            --output "$desktopFile.tmp"
          mv "$desktopFile.tmp" "$desktopFile"
        elif [ "${lib.boolToString pkgs.stdenv.hostPlatform.isLinux}" = "true" ]; then
          echo "ERROR: expected $desktopFile to exist on Linux" >&2
          exit 1
        fi

        electronBin="$(grep -aoE '/nix/store/[0-9a-z]+-electron-[^/[:cntrl:]]+/bin/electron' "${baseDesktop}/bin/t3code-desktop" | head -n1 || true)"
        if [ -z "$electronBin" ] || [ ! -x "$electronBin" ]; then
          echo "ERROR: could not extract electron binary path from ${baseDesktop}/bin/t3code-desktop" >&2
          exit 1
        fi

        rm -f "$out/bin/t3code-desktop"
        makeWrapper "$electronBin" "$out/bin/t3code-desktop" \
          --add-flags "$out/libexec/t3code/apps/desktop" \
          --inherit-argv0

        runHook postInstall
      '';

      passthru = baseDesktop.passthru or { };
      meta = baseDesktop.meta or { };
    };

  patchT3code =
    {
      baseT3code ? llmAgentsPackages.t3code,
      t3codeArgs ? { },
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    let
      patchedDesktop = patchUnwrappedDesktop {
        baseDesktop = baseT3code.unwrapped.desktop;
        inherit
          enableDesktopAction
          enableShortcut
          shortcutAccelerator
          strictPatches
          ;
      };
      patchedUnwrapped = baseT3code.unwrapped // {
        desktop = patchedDesktop;
      };
    in
    baseT3code.override (
      {
        t3code-unwrapped = patchedUnwrapped;
      }
      // t3codeArgs
    );

  patchDesktop =
    {
      baseT3code ? llmAgentsPackages.t3code,
      baseDesktop ? llmAgentsPackages.t3code-desktop,
      t3codeArgs ? { },
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    let
      patchedT3code = patchT3code {
        inherit
          baseT3code
          t3codeArgs
          enableDesktopAction
          enableShortcut
          shortcutAccelerator
          strictPatches
          ;
      };
    in
    baseDesktop.override {
      t3code = patchedT3code;
    };
}
