{
  description = "T3 Code Desktop (from llm-agents.nix) with New Window desktop action and Ctrl+Alt+N shortcut";

  inputs = {
    llm-agents.url = "github:numtide/llm-agents.nix";
    nixpkgs.follows = "llm-agents/nixpkgs";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      llm-agents,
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

        llmAgentsPackages = llm-agents.packages.${system};

        patchLib = import ./nix/patch-t3code.nix {
          inherit pkgs llmAgentsPackages;
          repoRoot = self;
        };

        t3code = patchLib.patchT3code { };
        t3code-strict = patchLib.patchT3code { strictPatches = true; };
        t3code-desktop = patchLib.patchDesktop { };
        t3code-desktop-strict = patchLib.patchDesktop { strictPatches = true; };
      in
      {
        packages = {
          default = t3code-desktop;
          inherit t3code t3code-desktop;
          t3code-unwrapped-desktop = t3code.unwrapped.desktop;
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
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            node ${self}/scripts/verify-patch-report.mjs \
              --strict \
              --desktop "${t3code-desktop-strict}/share/applications/t3code.desktop" \
              --app-dir "${t3code-strict.unwrapped.desktop}/libexec/t3code/apps/desktop" \
              "${t3code-desktop-strict}/share/t3code-new-window/patch-report.json"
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
        final: _prev:
        let
          patchLib = import ./nix/patch-t3code.nix {
            pkgs = final;
            llmAgentsPackages = llm-agents.packages.${final.stdenv.hostPlatform.system};
            repoRoot = self;
          };
        in
        {
          t3code = patchLib.patchT3code { };
          t3code-desktop = patchLib.patchDesktop { };
          t3codeNewWindowLib = patchLib;
        };
    };
}
