# typed: strict
# frozen_string_literal: true

# Homebrew formula template for woodchipper.
#
# Rendered by `node scripts/render-homebrew-formula.mjs --version X.Y.Z --sums SHA256SUMS`
# during release assembly and synced into `stuffbucket/homebrew-tap` (`Formula/woodchipper.rb`).
# Do not commit real versions or archive digests to this template.

class Woodchipper < Formula
  desc "Reverse-engineering Pi harness, skills, playbooks, and REA appliance"
  homepage "https://github.com/stuffbucket/woodchipper"
  url "https://github.com/stuffbucket/woodchipper/releases/download/vPLACEHOLDER_VERSION/woodchipper-vPLACEHOLDER_VERSION.tar.gz"
  version "PLACEHOLDER_VERSION"
  sha256 "PLACEHOLDER_SHA256"
  license "Apache-2.0"

  livecheck do
    url :stable
    strategy :github_latest
  end

  depends_on "pnpm" => :build
  depends_on "unzip" => :build
  depends_on "node"
  depends_on "openjdk@21"

  on_linux do
    depends_on "gcc" => :build
    depends_on "make" => :build
  end

  resource "ghidra" do
    url "https://github.com/NationalSecurityAgency/ghidra/releases/download/Ghidra_12.1.4_build/ghidra_12.1.4_PUBLIC_20260921.zip"
    sha256 "ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db"
  end

  def install
    libexec.install buildpath.children
    libexec.install buildpath/".pi", buildpath/".claude", buildpath/".claude-plugin", buildpath/".pnpmfile.cjs"
    ghidra_dir = libexec/"ghidra_12.1.4_PUBLIC"
    cd libexec do
      ENV["WOODCHIPPER_RELEASE_SOURCE"] = "1"
      ENV["WOODCHIPPER_NPM_REGISTRY"] = "https://packagefeedproxy.microsoft.io/npm/"
      ENV["WOODCHIPPER_GHIDRA_ARCHIVE"] = resource("ghidra").cached_download
      ENV["GHIDRA_INSTALL_DIR"] = ghidra_dir
      system formula_opt_bin("node")/"node", "scripts/install-ghidra.mjs"
      system formula_opt_bin("pnpm")/"pnpm", "install", "--frozen-lockfile", "--prod", "--filter",
             "@stuffbucket/woodchipper"
      system formula_opt_bin("node")/"node", "scripts/build-pi-overlay.mjs"
    end

    runtime_env = Language::Java.overridable_java_home_env("21").merge(
      "GHIDRA_INSTALL_DIR"              => ghidra_dir.to_s,
      "WOODCHIPPER_SKIP_GHIDRA_INSTALL" => "1",
    )
    (bin/"woodchipper").write_env_script libexec/"bin/woodchipper.mjs", runtime_env
    (bin/"woodchipper-ctl").write_env_script libexec/"scripts/woodchipper-ctl.mjs", runtime_env
  end

  def caveats
    <<~EOS
      By default, Woodchipper writes per-target workspaces, TRIAGE_MAP.md, and REPORT.md to:
        ~/woodchipper/workspaces/<workspace>/
      (or ./woodchipper/workspaces/<workspace>/ if ./woodchipper already exists in your current directory).
    EOS
  end

  test do
    assert_path_exists libexec/".pi/SYSTEM.md"
    assert_match "Woodchipper Pi Reverse-Engineering Harness", shell_output("#{bin}/woodchipper --help")
    output = shell_output("#{bin}/woodchipper-ctl peers --json")
    assert_match "[", output
  end
end
