#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	resolveReaEntryScript,
	resolveReaProviderEnv,
} from "../.pi/extensions/lib/triage.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function projectScopedDoctorReport(upstream) {
	const identity = upstream?.identity && typeof upstream.identity === "object" ? upstream.identity : {};
	const providerInspections = Array.isArray(upstream?.providerInspections)
		? upstream.providerInspections
				.filter((provider) => provider?.id === "ghidra")
				.map((provider) => ({
					id: provider.id,
					configured: provider.configured,
					available: provider.available,
					providerVersion: provider.providerVersion,
					registrationEnvironment: provider.registrationEnvironment,
					checks: Array.isArray(provider.checks)
						? provider.checks.map((check) => ({
								name: check.name,
								ok: check.ok,
								code: check.code,
								detail: check.detail,
								remediation: check.remediation,
								...(!check.ok && check.classification ? { classification: check.classification } : {}),
							}))
						: [],
				}))
		: [];
	return {
		healthy: Boolean(upstream?.healthy),
		scope: upstream?.scope ?? { mode: "explicit", providers: ["ghidra"], skill: false },
		scope_checks: Array.isArray(upstream?.scope_checks) ? upstream.scope_checks : [],
		providerInspections,
		identity: {
			cli_package_version: identity.cli_package_version ?? "unknown",
			catalog: identity.catalog ?? {},
		},
		note:
			"Woodchipper loads its project-local woodchipper-* skills and registers REA in-process; personal REA skill copies and global client registrations are intentionally outside this readiness scope.",
	};
}

export function runProjectDoctor(projectRoot = ROOT, env = process.env) {
	const commandEnv = resolveReaProviderEnv(env, projectRoot);
	const reaScript = resolveReaEntryScript(projectRoot);
	let stdout = "";
	try {
		stdout = execFileSync(process.execPath, [reaScript, "doctor", "--provider", "ghidra", "--json"], {
			cwd: projectRoot,
			env: commandEnv,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch (error) {
		stdout = typeof error?.stdout === "string" ? error.stdout : "";
		if (!stdout.trim()) throw error;
	}
	const upstream = JSON.parse(stdout.trim());
	return projectScopedDoctorReport(upstream);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const report = runProjectDoctor();
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
		if (!report.healthy) process.exitCode = 1;
	} catch (error) {
		process.stderr.write(`[woodchipper] Doctor failed: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
