import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
	createReleaseSourceManifest,
	hashSourceTree,
	verifyReleaseSourceManifest,
} from "../scripts/setup.mjs";
import {
	isPiOverlayCurrent,
	writePiOverlayStamp,
} from "../scripts/pi-overlay-stamp.mjs";

test("release source manifests bind packaged Pi and override trees", () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "wc-release-source-"));
	try {
		fs.mkdirSync(path.join(root, "vendor", "pi", "packages"), { recursive: true });
		fs.mkdirSync(path.join(root, "vendor", "overrides", "packages", "fast-uri"), { recursive: true });
		fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.2.3" }));
		fs.writeFileSync(
			path.join(root, "vendor", "overrides", "pi-audit.json"),
			JSON.stringify({ source: { commit: "abc123" } }),
		);
		fs.writeFileSync(path.join(root, "vendor", "pi", "packages", "runtime.js"), "export {};\n");
		fs.writeFileSync(path.join(root, "vendor", "overrides", "packages", "fast-uri", "index.js"), "module.exports = {};\n");

		const firstHash = hashSourceTree(path.join(root, "vendor", "pi"));
		assert.equal(firstHash, hashSourceTree(path.join(root, "vendor", "pi")));
		const manifest = createReleaseSourceManifest(root);
		fs.writeFileSync(path.join(root, "RELEASE_SOURCE.json"), `${JSON.stringify(manifest, null, 2)}\n`);
		assert.equal(verifyReleaseSourceManifest(root), true);

		fs.appendFileSync(path.join(root, "vendor", "pi", "packages", "runtime.js"), "// changed\n");
		assert.throws(() => verifyReleaseSourceManifest(root), /does not match/);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("Pi overlay stamps invalidate stale runtime builds", () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "wc-pi-stamp-"));
	try {
		fs.mkdirSync(path.join(root, "vendor", "overrides"), { recursive: true });
		fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
		fs.mkdirSync(path.join(root, ".woodchipper", "pi"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "vendor", "overrides", "pi-audit.json"),
			JSON.stringify({ source: { commit: "abc123" } }),
		);
		const builder = path.join(root, "scripts", "build-pi-overlay.mjs");
		fs.writeFileSync(builder, "// overlay v1\n");
		assert.equal(isPiOverlayCurrent(root), false);
		writePiOverlayStamp(root);
		assert.equal(isPiOverlayCurrent(root), true);
		fs.writeFileSync(builder, "// overlay v2\n");
		assert.equal(isPiOverlayCurrent(root), false);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
