import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAMP_NAME = ".woodchipper-overlay.json";

function sha256File(filePath) {
	return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function expectedPiOverlayStamp(projectRoot = ROOT) {
	const configPath = path.join(projectRoot, "vendor", "overrides", "pi-audit.json");
	const builderPath = path.join(projectRoot, "scripts", "build-pi-overlay.mjs");
	const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
	return {
		version: 1,
		sourceCommit: config.source.commit,
		configSha256: sha256File(configPath),
		builderSha256: sha256File(builderPath),
	};
}

export function piOverlayStampPath(projectRoot = ROOT) {
	return path.join(projectRoot, ".woodchipper", "pi", STAMP_NAME);
}

export function isPiOverlayCurrent(projectRoot = ROOT) {
	try {
		const actual = JSON.parse(fs.readFileSync(piOverlayStampPath(projectRoot), "utf8"));
		return JSON.stringify(actual) === JSON.stringify(expectedPiOverlayStamp(projectRoot));
	} catch {
		return false;
	}
}

export function writePiOverlayStamp(projectRoot = ROOT) {
	const stampPath = piOverlayStampPath(projectRoot);
	fs.writeFileSync(stampPath, `${JSON.stringify(expectedPiOverlayStamp(projectRoot), null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	return stampPath;
}
