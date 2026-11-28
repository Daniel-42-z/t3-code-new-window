{
  pkgs,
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
  patchUnwrapped =
    {
      baseUnwrapped ? pkgs.t3code.unwrapped,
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
      pname = "${baseUnwrapped.pname or "t3code-unwrapped"}-new-window";
      version = baseUnwrapped.version;

      dontUnpack = true;
      dontConfigure = true;
      dontBuild = true;
      dontPatchShebangs = true;
      preferLocalBuild = true;

      nativeBuildInputs = [
        pkgs.lndir
        pkgs.makeBinaryWrapper
        pkgs.nodejs
      ];

      installPhase = ''
        runHook preInstall

        mkdir -p "$out"
        lndir -silent "${baseUnwrapped}" "$out"

        mainBundle="$out/libexec/t3code/apps/desktop/dist-electron/main.cjs"
        if [ ! -e "$mainBundle" ]; then
          echo "ERROR: expected $mainBundle to exist" >&2
          exit 1
        fi
        if [ -L "$mainBundle" ]; then
          cp --remove-destination "$(readlink -f "$mainBundle")" "$mainBundle"
        fi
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

        electronBin="$(grep -aoE '/nix/store/[0-9a-z]+-electron-[^/[:cntrl:]]+/bin/electron' "${baseUnwrapped}/bin/t3code-desktop" | head -n1 || true)"
        if [ -z "$electronBin" ] || [ ! -x "$electronBin" ]; then
          echo "ERROR: could not extract electron binary path from ${baseUnwrapped}/bin/t3code-desktop" >&2
          exit 1
        fi

        rm -f "$out/bin/t3code-desktop"
        makeWrapper "$electronBin" "$out/bin/t3code-desktop" \
          --add-flags "$out/libexec/t3code/apps/desktop" \
          --inherit-argv0

        runHook postInstall
      '';

      passthru = baseUnwrapped.passthru or { };
      meta = baseUnwrapped.meta or { };
    };

  patchPackage =
    {
      basePackage ? pkgs.t3code,
      t3codeArgs ? { },
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    let
      patchedUnwrapped = patchUnwrapped {
        baseUnwrapped = basePackage.unwrapped;
        inherit
          enableDesktopAction
          enableShortcut
          shortcutAccelerator
          strictPatches
          ;
      };
    in
    basePackage.override (
      {
        t3code-unwrapped = patchedUnwrapped;
        t3code-resource-monitor = basePackage.resourceMonitor;
      }
      // t3codeArgs
    );
}
