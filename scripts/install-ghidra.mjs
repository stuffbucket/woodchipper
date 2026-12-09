#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const GHIDRA_RELEASE = JSON.parse(
	fs.readFileSync(path.join(SCRIPT_DIR, "ghidra-release.json"), "utf8"),
);
const OFFICIAL_GHIDRA_URL =
	"https://github.com/NationalSecurityAgency/ghidra/releases/download/Ghidra_12.1.4_build/ghidra_12.1.4_PUBLIC_20260921.zip";
if (GHIDRA_RELEASE.url !== OFFICIAL_GHIDRA_URL) {
	throw new Error("ghidra-release.json URL does not match the pinned official Ghidra release");
}

export function defaultGhidraInstallDir(homeDir = os.homedir()) {
	return path.join(homeDir, ".local", "share", "ghidra", GHIDRA_RELEASE.extractedRoot);
}

export function nativeDecompilerPlatform(platform = process.platform, arch = process.arch) {
	const key = `${platform}/${arch}`;
	const platforms = {
		"darwin/arm64": { directory: "mac_arm_64", executable: "decompile", build: "mac-arm64" },
		"darwin/x64": { directory: "mac_x86_64", executable: "decompile", build: "mac-x64" },
		"linux/arm64": { directory: "linux_arm_64", executable: "decompile", build: "linux-arm64" },
		"linux/x64": { directory: "linux_x86_64", executable: "decompile", build: "linux-x64" },
		"win32/x64": { directory: "win_x86_64", executable: "decompile.exe", build: null },
	};
	return platforms[key] ?? null;
}

function nativeDecompilerMatchesHost(filePath, platform, arch) {
	try {
		const fd = fs.openSync(filePath, "r");
		try {
			const header = Buffer.alloc(4096);
			const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
			if (platform === "darwin" && bytesRead >= 8) {
				const magic = header.readUInt32LE(0);
				const cpuType = header.readUInt32LE(4);
				return magic === 0xfeedfacf &&
					((arch === "arm64" && cpuType === 0x0100000c) || (arch === "x64" && cpuType === 0x01000007));
			}
			if (platform === "linux" && bytesRead >= 20) {
				const isElf = header[0] === 0x7f && header.subarray(1, 4).toString("ascii") === "ELF";
				const littleEndian = header[5] === 1;
				const machine = littleEndian ? header.readUInt16LE(18) : header.readUInt16BE(18);
				return isElf && header[4] === 2 &&
					((arch === "arm64" && machine === 183) || (arch === "x64" && machine === 62));
			}
			if (platform === "win32" && arch === "x64" && bytesRead >= 64 && header.toString("ascii", 0, 2) === "MZ") {
				const peOffset = header.readUInt32LE(60);
				return peOffset + 6 <= bytesRead && header.toString("ascii", peOffset, peOffset + 4) === "PE\0\0" &&
					header.readUInt16LE(peOffset + 4) === 0x8664;
			}
			return false;
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return false;
	}
}

function parseProperties(source) {
	const values = new Map();
	for (const rawLine of String(source).split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#") || line.startsWith("!")) continue;
		const separator = line.search(/[:=]/);
		if (separator === -1) continue;
		values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
	}
	return values;
}

export function validateGhidraInstall(
	installDir,
	{ platform = process.platform, arch = process.arch, requireNativeDecompiler = true } = {},
) {
	const reasons = [];
	const root = path.resolve(installDir);
	const propertiesPath = path.join(root, "Ghidra", "application.properties");
	let properties = new Map();
	try {
		properties = parseProperties(fs.readFileSync(propertiesPath, "latin1"));
	} catch {
		reasons.push(`missing ${propertiesPath}`);
	}
	if (properties.get("application.version") !== GHIDRA_RELEASE.version) {
		reasons.push(`expected application.version=${GHIDRA_RELEASE.version}`);
	}
	if (properties.get("application.release.name") !== GHIDRA_RELEASE.releaseName) {
		reasons.push(`expected application.release.name=${GHIDRA_RELEASE.releaseName}`);
	}

	const headless = path.join(root, "support", platform === "win32" ? "analyzeHeadless.bat" : "analyzeHeadless");
	if (!fs.existsSync(headless)) {
		reasons.push(`missing ${headless}`);
	} else if (platform !== "win32") {
		try {
			fs.accessSync(headless, fs.constants.X_OK);
		} catch {
			reasons.push(`headless launcher is not executable: ${headless}`);
		}
	}

	const native = nativeDecompilerPlatform(platform, arch);
	let decompilerPath;
	if (!native) {
		reasons.push(`unsupported host ${platform}/${arch}`);
	} else {
		const decompilerCandidates = ["os", path.join("build", "os")].map((layout) =>
			path.join(
				root,
				"Ghidra",
				"Features",
				"Decompiler",
				layout,
				native.directory,
				native.executable,
			),
		);
		decompilerPath = decompilerCandidates.find((candidate) => fs.existsSync(candidate)) ?? decompilerCandidates[0];
		if (requireNativeDecompiler && !fs.existsSync(decompilerPath)) {
			reasons.push(`missing host-native decompiler (${decompilerCandidates.join(" or ")})`);
		} else if (requireNativeDecompiler) {
			if (platform !== "win32") {
				try {
					fs.accessSync(decompilerPath, fs.constants.X_OK);
				} catch {
					reasons.push(`host-native decompiler is not executable: ${decompilerPath}`);
				}
			}
			if (!nativeDecompilerMatchesHost(decompilerPath, platform, arch)) {
				reasons.push(`native decompiler header does not match ${platform}/${arch}: ${decompilerPath}`);
			}
		}
	}

	return { ok: reasons.length === 0, root, propertiesPath, headless, decompilerPath, reasons };
}

export function isGhidraInstallReady(
	installDir = process.env.GHIDRA_INSTALL_DIR || defaultGhidraInstallDir(),
	options,
) {
	return validateGhidraInstall(installDir, options).ok;
}

async function hashFile(filePath) {
	const hash = createHash("sha256");
	let size = 0;
	for await (const chunk of fs.createReadStream(filePath)) {
		size += chunk.length;
		hash.update(chunk);
	}
	return { size, sha256: hash.digest("hex") };
}

export async function verifyGhidraArchive(filePath) {
	const observed = await hashFile(filePath);
	if (observed.size !== GHIDRA_RELEASE.size) {
		throw new Error(`Ghidra archive size mismatch: expected ${GHIDRA_RELEASE.size}, got ${observed.size}`);
	}
	if (observed.sha256 !== GHIDRA_RELEASE.sha256) {
		throw new Error(`Ghidra archive SHA-256 mismatch: expected ${GHIDRA_RELEASE.sha256}, got ${observed.sha256}`);
	}
	return observed;
}

async function downloadArchive(url, destination, timeoutMs) {
	const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
	if (!response.ok || !response.body) {
		throw new Error(`Ghidra download failed (${response.status} ${response.statusText})`);
	}
	const declaredSize = Number(response.headers.get("content-length"));
	if (Number.isFinite(declaredSize) && declaredSize > 0 && declaredSize !== GHIDRA_RELEASE.size) {
		throw new Error(`Ghidra download Content-Length mismatch: expected ${GHIDRA_RELEASE.size}, got ${declaredSize}`);
	}
	await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(destination, { mode: 0o600 }));
}

function requireHostCommand(command, args, remediation) {
	try {
		execFileSync(command, args, { stdio: "ignore", timeout: 10_000 });
	} catch {
		throw new Error(`Missing required host command '${command}'. ${remediation}`);
	}
}

function assertSafeArchiveEntries(archivePath) {
	requireHostCommand("unzip", ["-v"], "Install unzip and retry Ghidra setup.");
	const listing = execFileSync("unzip", ["-Z1", archivePath], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		maxBuffer: 32 * 1024 * 1024,
	});
	const prefix = `${GHIDRA_RELEASE.extractedRoot}/`;
	for (const entry of listing.split(/\r?\n/).filter(Boolean)) {
		const segments = entry.split("/");
		if (
			entry.includes("\\") ||
			entry.startsWith("/") ||
			entry.includes("\0") ||
			segments.includes("..") ||
			(entry !== GHIDRA_RELEASE.extractedRoot && !entry.startsWith(prefix))
		) {
			throw new Error(`Unsafe or unexpected Ghidra archive entry: ${entry}`);
		}
	}
}

function ensureNativeDecompiler(installRoot, platform = process.platform, arch = process.arch) {
	const native = nativeDecompilerPlatform(platform, arch);
	if (!native) throw new Error(`Automatic Ghidra provisioning does not support ${platform}/${arch}`);
	const validation = validateGhidraInstall(installRoot, {
		platform,
		arch,
		requireNativeDecompiler: false,
	});
	if (validation.reasons.length > 0) {
		throw new Error(`Extracted Ghidra tree is invalid: ${validation.reasons.join("; ")}`);
	}
	if (fs.existsSync(validation.decompilerPath)) {
		if (platform !== "win32") fs.chmodSync(validation.decompilerPath, 0o755);
		return validation.decompilerPath;
	}
	if (!native.build) {
		throw new Error(`Official Ghidra archive is missing ${validation.decompilerPath}`);
	}

	requireHostCommand("make", ["--version"], "Install make and retry Ghidra setup.");
	requireHostCommand("g++", ["--version"], "Install a host C++ compiler (Xcode Command Line Tools on macOS, g++ on Linux) and retry.");
	const sourceDir = path.join(
		installRoot,
		"Ghidra",
		"Features",
		"Decompiler",
		"src",
		"decompile",
		"cpp",
	);
	const args = ["ghidra_opt"];
	if (native.build === "mac-arm64") args.push("ARCH_TYPE=-arch arm64", `OSDIR=${native.directory}`);
	if (native.build === "linux-arm64") args.push("ARCH_TYPE=", `OSDIR=${native.directory}`);
	execFileSync("make", args, { cwd: sourceDir, stdio: "inherit" });

	const built = path.join(sourceDir, "ghidra_opt");
	if (!fs.existsSync(built)) throw new Error(`Ghidra native build did not produce ${built}`);
	fs.mkdirSync(path.dirname(validation.decompilerPath), { recursive: true });
	fs.copyFileSync(built, validation.decompilerPath, fs.constants.COPYFILE_EXCL);
	fs.chmodSync(validation.decompilerPath, 0o755);
	return validation.decompilerPath;
}

export async function installGhidra({ env = process.env, homeDir = os.homedir() } = {}) {
	if (env.WOODCHIPPER_SKIP_GHIDRA_INSTALL === "1") {
		return { installed: false, skipped: true, reason: "WOODCHIPPER_SKIP_GHIDRA_INSTALL=1" };
	}
	const destination = path.resolve(env.GHIDRA_INSTALL_DIR || defaultGhidraInstallDir(homeDir));
	if (fs.existsSync(destination)) {
		const existing = validateGhidraInstall(destination);
		if (existing.ok) {
			return { installed: false, skipped: false, destination, validation: existing };
		}
		const metadataOnly = validateGhidraInstall(destination, { requireNativeDecompiler: false });
		if (metadataOnly.ok) {
			ensureNativeDecompiler(destination);
			const repaired = validateGhidraInstall(destination);
			if (repaired.ok) {
				return { installed: false, repaired: true, skipped: false, destination, validation: repaired };
			}
		}
		throw new Error(`Refusing to overwrite incompatible Ghidra tree at ${destination}: ${existing.reasons.join("; ")}`);
	}

	requireHostCommand("unzip", ["-v"], "Install unzip and retry Ghidra setup.");
	const hostNative = nativeDecompilerPlatform();
	if (hostNative?.build === "mac-arm64" || hostNative?.build === "mac-x64" || hostNative?.build === "linux-arm64") {
		requireHostCommand("make", ["--version"], "Install make and retry Ghidra setup.");
		requireHostCommand("g++", ["--version"], "Install a host C++ compiler (Xcode Command Line Tools on macOS, g++ on Linux) and retry.");
	}

	const suppliedArchive = env.WOODCHIPPER_GHIDRA_ARCHIVE?.trim();
	const downloadTimeoutMs = Number(env.WOODCHIPPER_GHIDRA_DOWNLOAD_TIMEOUT_MS || 30 * 60 * 1000);
	if (!Number.isInteger(downloadTimeoutMs) || downloadTimeoutMs < 1000 || downloadTimeoutMs > 2 * 60 * 60 * 1000) {
		throw new Error("WOODCHIPPER_GHIDRA_DOWNLOAD_TIMEOUT_MS must be an integer between 1000 and 7200000");
	}
	const cacheDir = path.resolve(
		env.WOODCHIPPER_GHIDRA_CACHE_DIR || path.join(homeDir, ".cache", "woodchipper", "downloads"),
	);
	fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
	const cachedArchive = path.join(cacheDir, GHIDRA_RELEASE.asset);
	let archivePath = suppliedArchive ? path.resolve(suppliedArchive) : cachedArchive;
	if (!suppliedArchive && fs.existsSync(cachedArchive)) {
		try {
			await verifyGhidraArchive(cachedArchive);
		} catch {
			fs.rmSync(cachedArchive, { force: true });
		}
	}
	if (!fs.existsSync(archivePath)) {
		if (suppliedArchive) throw new Error(`Preseeded Ghidra archive does not exist: ${archivePath}`);
		const partial = `${cachedArchive}.${process.pid}.partial`;
		try {
			await downloadArchive(OFFICIAL_GHIDRA_URL, partial, downloadTimeoutMs);
			await verifyGhidraArchive(partial);
			fs.renameSync(partial, cachedArchive);
		} finally {
			fs.rmSync(partial, { force: true });
		}
		archivePath = cachedArchive;
	}
	await verifyGhidraArchive(archivePath);
	assertSafeArchiveEntries(archivePath);

	const parent = path.dirname(destination);
	fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
	const staging = fs.mkdtempSync(path.join(parent, ".ghidra-install-"));
	try {
		execFileSync("unzip", ["-q", archivePath, "-d", staging], { stdio: "inherit" });
		const extracted = path.join(staging, GHIDRA_RELEASE.extractedRoot);
		ensureNativeDecompiler(extracted);
		const validation = validateGhidraInstall(extracted);
		if (!validation.ok) throw new Error(`Provisioned Ghidra failed validation: ${validation.reasons.join("; ")}`);
		if (fs.existsSync(destination)) {
			const raced = validateGhidraInstall(destination);
			if (!raced.ok) throw new Error(`Ghidra destination appeared with incompatible contents: ${destination}`);
			return { installed: false, skipped: false, destination, validation: raced };
		}
		fs.renameSync(extracted, destination);
		return { installed: true, skipped: false, destination, validation: validateGhidraInstall(destination) };
	} finally {
		fs.rmSync(staging, { recursive: true, force: true });
	}
}

async function main() {
	const result = await installGhidra();
	if (result.skipped) {
		console.log(`[woodchipper] Skipped Ghidra provisioning (${result.reason}).`);
	} else if (result.installed) {
		console.log(`[woodchipper] Installed Ghidra ${GHIDRA_RELEASE.version} at ${result.destination}.`);
	} else if (result.repaired) {
		console.log(`[woodchipper] Built the host-native Ghidra decompiler at ${result.destination}.`);
	} else {
		console.log(`[woodchipper] Ghidra ${GHIDRA_RELEASE.version} ready at ${result.destination}.`);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`[woodchipper] Ghidra setup failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}
