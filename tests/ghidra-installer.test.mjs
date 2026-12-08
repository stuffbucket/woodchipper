import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
	GHIDRA_RELEASE,
	defaultGhidraInstallDir,
	installGhidra,
	nativeDecompilerPlatform,
	validateGhidraInstall,
} from "../scripts/install-ghidra.mjs";

test("Ghidra release manifest pins the verified 12.1.4 archive", () => {
	assert.equal(GHIDRA_RELEASE.version, "12.1.4");
	assert.equal(GHIDRA_RELEASE.asset, "ghidra_12.1.4_PUBLIC_20260921.zip");
	assert.equal(GHIDRA_RELEASE.size, 569649598);
	assert.equal(GHIDRA_RELEASE.sha256, "ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db");
	assert.match(GHIDRA_RELEASE.url, /^https:\/\/github\.com\/NationalSecurityAgency\/ghidra\/releases\/download\//);
	assert.equal(defaultGhidraInstallDir("/tmp/home"), "/tmp/home/.local/share/ghidra/ghidra_12.1.4_PUBLIC");
});

test("host-native Ghidra decompiler directories are deterministic", () => {
	assert.deepEqual(nativeDecompilerPlatform("darwin", "arm64"), {
		directory: "mac_arm_64",
		executable: "decompile",
		build: "mac-arm64",
	});
	assert.equal(nativeDecompilerPlatform("linux", "x64").directory, "linux_x86_64");
	assert.equal(nativeDecompilerPlatform("linux", "arm64").directory, "linux_arm_64");
	assert.equal(nativeDecompilerPlatform("win32", "x64").executable, "decompile.exe");
	assert.equal(nativeDecompilerPlatform("darwin", "ia32"), null);
});

test("Ghidra validation requires matching metadata, headless launcher, and native decompiler", () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wc-ghidra-validate-"));
	try {
		const platform = "darwin";
		const arch = "arm64";
		const native = nativeDecompilerPlatform(platform, arch);
		const properties = path.join(tmp, "Ghidra", "application.properties");
		const headless = path.join(tmp, "support", "analyzeHeadless");
		const decompiler = path.join(tmp, "Ghidra", "Features", "Decompiler", "os", native.directory, "decompile");
		fs.mkdirSync(path.dirname(properties), { recursive: true });
		fs.mkdirSync(path.dirname(headless), { recursive: true });
		fs.mkdirSync(path.dirname(decompiler), { recursive: true });
		fs.writeFileSync(properties, "application.version=12.1.4\napplication.release.name=PUBLIC\n", "latin1");
		fs.writeFileSync(headless, "#!/bin/sh\n", { mode: 0o755 });
		const machHeader = Buffer.alloc(32);
		machHeader.writeUInt32LE(0xfeedfacf, 0);
		machHeader.writeUInt32LE(0x0100000c, 4);
		fs.writeFileSync(decompiler, machHeader, { mode: 0o755 });
		assert.equal(validateGhidraInstall(tmp, { platform, arch }).ok, true);
		fs.chmodSync(headless, 0o644);
		assert.ok(
			validateGhidraInstall(tmp, { platform, arch }).reasons.some((reason) => reason.includes("not executable")),
		);
		fs.chmodSync(headless, 0o755);

		fs.writeFileSync(properties, "application.version=12.1.3\napplication.release.name=PUBLIC\n", "latin1");
		const mismatch = validateGhidraInstall(tmp, { platform, arch });
		assert.equal(mismatch.ok, false);
		assert.ok(mismatch.reasons.some((reason) => reason.includes("application.version=12.1.4")));
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("Ghidra installer supports an explicit provisioning opt-out", async () => {
	const result = await installGhidra({
		env: { WOODCHIPPER_SKIP_GHIDRA_INSTALL: "1" },
		homeDir: "/tmp/unused-home",
	});
	assert.deepEqual(result, {
		installed: false,
		skipped: true,
		reason: "WOODCHIPPER_SKIP_GHIDRA_INSTALL=1",
	});
});
