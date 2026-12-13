{
  pkgs,
  t3codeNix,
  repoRoot,
}:
let
  lib = pkgs.lib;
  patchScriptsDir = "${repoRoot}/scripts";
  versions = import "${t3codeNix}/versions.nix";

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
  patchAppImagePackage =
    {
      pname ? "t3code",
      version ? versions.stable.version,
      hash ? versions.stable.hash,
      url ? versions.stable.url,
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    let
      src = pkgs.fetchurl {
        inherit url hash;
      };
      appimageContents = pkgs.appimageTools.extract {
        inherit pname version src;
      };
      flags = mkPatchFlags {
        inherit
          enableDesktopAction
          enableShortcut
          shortcutAccelerator
          strictPatches
          ;
      };
      patchedContents = pkgs.stdenvNoCC.mkDerivation {
        pname = "${pname}-new-window-contents";
        inherit version;

        dontUnpack = true;
        dontConfigure = true;
        dontBuild = true;
        dontFixup = true;
        preferLocalBuild = true;

        nativeBuildInputs = [
          pkgs.lndir
          pkgs.nodejs
        ];

        installPhase = ''
          runHook preInstall

          mkdir -p "$out"
          lndir -silent "${appimageContents}" "$out"

          if [ ! -e "${appimageContents}/AppRun" ]; then
            echo "ERROR: expected ${appimageContents}/AppRun to exist" >&2
            exit 1
          fi

          appBin="$(sed -n 's/^BIN="\$APPDIR\/\([^"]*\)"$/\1/p' "${appimageContents}/AppRun" | head -n1)"
          if [ -z "$appBin" ]; then
            appBin="t3code"
          fi
          if [ ! -f "${appimageContents}/$appBin" ]; then
            echo "ERROR: expected Electron binary ${appimageContents}/$appBin to exist" >&2
            exit 1
          fi

          rm -f "$out/AppRun" "$out/$appBin"
          cp -p "${appimageContents}/AppRun" "$out/AppRun"
          cp -p "${appimageContents}/$appBin" "$out/$appBin"

          origAsar="${appimageContents}/resources/app.asar"
          asarPath="$out/resources/app.asar"
          if [ ! -e "$origAsar" ]; then
            echo "ERROR: expected $origAsar to exist" >&2
            exit 1
          fi

          rm -f "$asarPath"
          ${pkgs.nodejs}/bin/node ${patchScriptsDir}/patch-bundle.mjs \
            --asar "$origAsar" \
            --asar-out "$asarPath" \
            --report "$out/share/t3code-new-window/patch-report.json" \
            ${flags}

          runHook postInstall
        '';
      };
    in
    pkgs.appimageTools.wrapAppImage {
      inherit pname version;
      src = patchedContents;

      extraInstallCommands = ''
        install -m 444 -D ${patchedContents}/t3code.desktop $out/share/applications/${pname}.desktop
        substituteInPlace $out/share/applications/${pname}.desktop \
          --replace-fail 'Exec=AppRun' 'Exec=${pname}'

        ${pkgs.nodejs}/bin/node ${patchScriptsDir}/render-desktop-actions.mjs \
          --report "${patchedContents}/share/t3code-new-window/patch-report.json" \
          --input "$out/share/applications/${pname}.desktop" \
          --output "$out/share/applications/${pname}.desktop.tmp"
        mv "$out/share/applications/${pname}.desktop.tmp" "$out/share/applications/${pname}.desktop"

        install -m 444 -D "${patchedContents}/share/t3code-new-window/patch-report.json" \
          "$out/share/t3code-new-window/patch-report.json"

        cp -r ${patchedContents}/usr/share/icons $out/share

        if [ "${pname}" != "t3code" ]; then
          substituteInPlace $out/share/applications/${pname}.desktop \
            --replace-fail 'Icon=t3code' 'Icon=${pname}'
          chmod -R u+w $out/share/icons
          find $out/share/icons -name 't3code.png' -execdir mv {} '${pname}.png' \;
        fi
      '';

      extraBwrapArgs = [
        "--bind-try /etc/nixos/ /etc/nixos/"
      ];

      dieWithParent = false;

      extraPkgs =
        pkgs: with pkgs; [
          autoPatchelfHook
        ];

      passthru = {
        inherit appimageContents patchedContents;
      };
    };

  patchT3code =
    args@{
      pname ? "t3code",
      version ? versions.stable.version,
      hash ? versions.stable.hash,
      url ? versions.stable.url,
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    patchAppImagePackage args;

  patchT3codeNightly =
    args@{
      pname ? "t3code-nightly",
      version ? versions.nightly.version,
      hash ? versions.nightly.hash,
      url ? versions.nightly.url,
      enableDesktopAction ? true,
      enableShortcut ? true,
      shortcutAccelerator ? "CmdOrCtrl+Alt+N",
      strictPatches ? false,
    }:
    patchAppImagePackage (
      {
        inherit
          pname
          version
          hash
          url
          ;
      }
      // args
    );

  patchDesktop = patchT3code;
}
