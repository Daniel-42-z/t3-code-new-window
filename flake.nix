{
  description = "T3 Code Desktop (from rodeyseijkens/t3code-nix) with New Window desktop action and Ctrl+Alt+N shortcut";

  inputs = {
    t3code-nix.url = "github:rodeyseijkens/t3code-nix";
    nixpkgs.follows = "t3code-nix/nixpkgs";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      t3code-nix,
      nixpkgs,
      flake-utils,
    }:
    let
      supportedSystems = [
        "x86_64-linux"
      ];
    in
    flake-utils.lib.eachSystem supportedSystems (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        patchLib = import ./nix/patch-t3code.nix {
          inherit pkgs;
          t3codeNix = t3code-nix;
          repoRoot = self;
        };

        t3code = patchLib.patchT3code { };
        t3code-strict = patchLib.patchT3code { strictPatches = true; };
        t3code-nightly = patchLib.patchT3codeNightly { };
      in
      {
        packages = {
          default = t3code;
          inherit t3code t3code-nightly;
          t3code-desktop = t3code;
        };

        checks = {
          unit-tests = pkgs.runCommand "t3code-new-window-unit-tests" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            cp -r ${self}/* .
            node --test tests/*.test.mjs
            touch "$out"
          '';

          verify-t3code-desktop = pkgs.runCommand "verify-t3code-desktop-new-window" {
            nativeBuildInputs = [
              pkgs.asar
              pkgs.nodejs
            ];
          } ''
            node ${self}/scripts/verify-patch-report.mjs \
              --strict \
              --desktop "${t3code-strict}/share/applications/t3code.desktop" \
              --appimage-dir "${t3code-strict.patchedContents}" \
              --original-asar "${t3code-strict.appimageContents}/resources/app.asar" \
              "${t3code-strict}/share/t3code-new-window/patch-report.json"

            orig_unpacked="$(asar list --is-pack "${t3code-strict.appimageContents}/resources/app.asar" | grep -c '^unpack' || true)"
            patched_unpacked="$(asar list --is-pack "${t3code-strict.patchedContents}/resources/app.asar" | grep -c '^unpack' || true)"
            if [ "$orig_unpacked" -eq 0 ] || [ "$orig_unpacked" -ne "$patched_unpacked" ]; then
              echo "ERROR: unpacked ASAR entry count mismatch (original=$orig_unpacked, patched=$patched_unpacked)" >&2
              exit 1
            fi

            touch "$out"
          '';
        };

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            asar
            nodejs
            jq
            gh
          ];
        };
      }
    )
    // {
      overlays.default =
        final: _prev:
        let
          patchLib = import ./nix/patch-t3code.nix {
            pkgs = final;
            t3codeNix = t3code-nix;
            repoRoot = self;
          };
        in
        {
          t3code = patchLib.patchT3code { };
          t3code-nightly = patchLib.patchT3codeNightly { };
          t3code-desktop = patchLib.patchDesktop { };
          t3codeNewWindowLib = patchLib;
        };

      nixosModules.default =
        { pkgs, ... }:
        {
          programs.appimage.enable = true;
          programs.appimage.binfmt = true;

          environment.systemPackages = [
            self.packages.${pkgs.stdenv.hostPlatform.system}.t3code
          ];
        };
    };
}
