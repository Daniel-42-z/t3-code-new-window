{
  description = "T3 Code Linux package with New Window desktop action and Ctrl+Alt+N shortcut";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
    in
    flake-utils.lib.eachSystem supportedSystems (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
        };

        patchLib = import ./nix/patch-t3code.nix {
          inherit pkgs;
          repoRoot = self;
        };

        t3code = patchLib.patchPackage { };
        t3code-strict = patchLib.patchPackage { strictPatches = true; };
      in
      {
        packages = {
          default = t3code;
          inherit t3code;
          t3code-unwrapped = t3code.unwrapped;
        };

        checks = {
          unit-tests = pkgs.runCommand "t3code-new-window-unit-tests" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            cp -r ${self}/* .
            node --test tests/*.test.mjs
            touch "$out"
          '';

          verify-t3code = pkgs.runCommand "verify-t3code-new-window" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            node ${self}/scripts/verify-patch-report.mjs \
              --strict \
              --desktop "${t3code-strict}/share/applications/t3code.desktop" \
              "${t3code-strict}/share/t3code-new-window/patch-report.json"
            touch "$out"
          '';
        };

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            nodejs
            jq
            gh
          ];
        };
      }
    )
    // {
      overlays.default =
        final: prev:
        let
          patchLib = import ./nix/patch-t3code.nix {
            pkgs = final;
            repoRoot = self;
          };
        in
        {
          t3code = patchLib.patchPackage { basePackage = prev.t3code; };
          t3codeNewWindowLib = patchLib;
        };
    };
}
