#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { installGhidra } from "./install-ghidra.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RELEASE_MANIFEST_PATH = path.join(ROOT, "RELEASE_SOURCE.json");

function readJson(filePath) {
	return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function hashSourceTree(root) {
	const hash = createHash("sha256");
	const visit = (directory, relative = "") => {
		const entries = fs.readdirSync(directory, { withFileTypes: true })
			.filter((entry) => entry.name !== ".git" && entry.name !== "node_modules")
			.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const entry of entries) {
			const rel = relative ? `${relative}/${entry.name}` : entry.name;
			const full = path.join(directory, entry.name);
			if (entry.isDirectory()) {
				hash.update(`D\0${rel}\0`);
				visit(full, rel);
			} else if (entry.isSymbolicLink()) {
				hash.update(`L\0${rel}\0${fs.readlinkSync(full)}\0`);
			} else if (entry.isFile()) {
				const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
				const descriptor = fs.openSync(full, flags);
				try {
					const stat = fs.fstatSync(descriptor);
					if (!stat.isFile()) throw new Error(`Release source entry changed while hashing: ${full}`);
					hash.update(`F\0${rel}\0${stat.size}\0`);
					hash.update(fs.readFileSync(descriptor));
				} finally {
					fs.closeSync(descriptor);
				}
			}
		}
	};
	visit(root);
	return hash.digest("hex");
}

export function createReleaseSourceManifest(root = ROOT) {
	const packageJson = readJson(path.join(root, "package.json"));
	const piConfig = readJson(path.join(root, "vendor", "overrides", "pi-audit.json"));
	return {
		version: 1,
		packageVersion: packageJson.version,
		piCommit: piConfig.source.commit,
		trees: {
			"vendor/pi": hashSourceTree(path.join(root, "vendor", "pi")),
			"vendor/overrides/packages": hashSourceTree(path.join(root, "vendor", "overrides", "packages")),
		},
	};
}

export function verifyReleaseSourceManifest(root = ROOT) {
	const manifestPath = path.join(root, "RELEASE_SOURCE.json");
	if (!fs.existsSync(manifestPath)) return false;
	const expected = readJson(manifestPath);
	const observed = createReleaseSourceManifest(root);
	if (JSON.stringify(expected) !== JSON.stringify(observed)) {
		throw new Error("Release source manifest does not match the packaged Pi and override trees");
	}
	return true;
}

function run(command, args, env = process.env) {
	execFileSync(command, args, { cwd: ROOT, env, stdio: "inherit" });
}

export async function setup() {
	const isGitCheckout = fs.existsSync(path.join(ROOT, ".git"));
	const releaseSource = !isGitCheckout && verifyReleaseSourceManifest(ROOT);
	if (!isGitCheckout && !releaseSource) {
		throw new Error("Setup requires either a Git checkout or a verified Woodchipper release source manifest");
	}

	await installGhidra();
	if (isGitCheckout) {
		run("git", ["submodule", "update", "--init", "--recursive"]);
		run(process.execPath, [path.join(ROOT, "scripts", "build-vendor-overrides.mjs")]);
	}

	run("pnpm", ["install", "--frozen-lockfile"]);
	const env = releaseSource ? { ...process.env, WOODCHIPPER_RELEASE_SOURCE: "1" } : process.env;
	run("pnpm", ["run", "build:harness", "--", "--with-submodule-build"], env);
}

async function main() {
	if (process.argv[2] === "--write-release-manifest") {
		const output = path.resolve(process.argv[3] || RELEASE_MANIFEST_PATH);
		fs.writeFileSync(output, `${JSON.stringify(createReleaseSourceManifest(ROOT), null, 2)}\n`, "utf8");
		return;
	}
	await setup();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`[woodchipper] Setup failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}
