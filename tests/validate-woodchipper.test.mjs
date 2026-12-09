import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const EXPECTED_SKILLS = [
  'woodchipper',
  'woodchipper-setup',
  'woodchipper-native',
  'woodchipper-js-web',
  'woodchipper-mobile-managed',
  'woodchipper-firmware-signals',
  'woodchipper-runtime',
  'woodchipper-reconstruction',
  'woodchipper-audit'
]

const EXPECTED_WORKFLOWS = [
  'triage-target.js',
  'trace-feature.js',
  'clean-room-spec.js',
  'security-audit.js',
  'version-diff.js'
]

test('all 9 woodchipper skills exist, have valid frontmatter, and stay under 500 lines', () => {
  for (const skill of EXPECTED_SKILLS) {
    const p = path.join(ROOT, 'skills', skill, 'SKILL.md')
    assert.ok(fs.existsSync(p), `Missing ${p}`)
    const content = fs.readFileSync(p, 'utf8')
    const lines = content.split('\n').length
    assert.ok(lines <= 500, `${skill}/SKILL.md has ${lines} lines (max 500)`)
    assert.match(content, new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n[\\s\\S]*?\\n---`, 'm'))
  }
})

test('all 5 multi-agent workflows exist and begin with a pure literal meta export', () => {
  for (const wf of EXPECTED_WORKFLOWS) {
    const p = path.join(ROOT, '.claude', 'workflows', wf)
    assert.ok(fs.existsSync(p), `Missing ${p}`)
    const content = fs.readFileSync(p, 'utf8')
    assert.ok(content.startsWith('export const meta = {'), `${wf} must begin with export const meta = {`)
    assert.doesNotMatch(content, /\bDate\.now\s*\(|\bMath\.random\s*\(/, `${wf} must be deterministic`)
  }
})

test('MCP and runtime hooks remain owned by project-local Pi configuration', async () => {
  for (const rel of [
    '.mcp.json',
    '.claude/settings.json',
    '.claude/hooks',
    '.claude-plugin/hooks'
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} must not configure Claude Code`)
  }
  const localSettingsPath = path.join(ROOT, '.claude/settings.local.json')
  if (fs.existsSync(localSettingsPath)) {
    const localSettings = JSON.parse(fs.readFileSync(localSettingsPath, 'utf8'))
    assert.equal(Boolean(localSettings.mcpServers || localSettings.hooks), false)
  }

  const piSettings = JSON.parse(fs.readFileSync(path.join(ROOT, '.pi', 'settings.json'), 'utf8'))
  assert.equal(piSettings.defaultProvider, 'maximal')
  assert.equal(piSettings.defaultModel, 'claude-sonnet-5-5-20260301')
  assert.equal(piSettings.quietStartup, true)
  assert.ok(piSettings.extensions.includes('./extensions/woodchipper-maximal.ts'))
  assert.ok(piSettings.extensions.includes('./extensions/woodchipper-rea.ts'))

  const reaExtension = fs.readFileSync(path.join(ROOT, '.pi', 'extensions', 'woodchipper-rea.ts'), 'utf8')
  assert.match(reaExtension, /pi\.registerMcpServer\("rea"/)
  assert.match(reaExtension, /cwd: projectRoot/)

  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(packageJson.files.includes('.mcp.json'), false)
  assert.doesNotMatch(packageJson.scripts.doctor, /--client\s+(?:claude_code|pi)/)
  assert.doesNotMatch(packageJson.scripts.doctor, /--skill/)

  const { projectScopedDoctorReport } = await import(path.join(ROOT, 'scripts', 'doctor.mjs'))
  const scopedDoctor = projectScopedDoctorReport({
    healthy: true,
    scope: { mode: 'explicit', providers: ['ghidra'], skill: false },
    scope_checks: [{ name: 'ghidra', ok: true, classification: 'healthy' }],
    informational_checks: [{ name: 'skill:identity', ok: false, classification: 'config_drift' }],
    identity: { cli_package_version: '6.7.0', catalog: { counts: { mcp_tools: 207 } } }
  })
  assert.equal(scopedDoctor.healthy, true)
  assert.doesNotMatch(JSON.stringify(scopedDoctor), /config_drift|skill:identity/)
})

test('temporary proxy-gap packages stay isolated as Docker-built submodule overrides', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const workspaceConfig = fs.readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8')
  assert.match(
    workspaceConfig,
    /^packages:\n  - site\n\npnpmfile: \.pnpmfile\.cjs\n\noverrides:\n  # jose v6\.2\.13 source SHA 316b7f2cb41b8377515d9cc2e81e03f8e50ee935\n  jose: link:vendor\/overrides\/packages\/jose\n  # fast-uri v3\.1\.9 source SHA 0def70338a0fa2f12a10c83ae8eafc2139ae9a07\n  fast-uri: link:vendor\/overrides\/packages\/fast-uri\n  # GHSA-mrhx-c7xc-m3w5 is fixed in zod >=4\.6\.6; 4\.6\.7 is mirrored by the proxy\.\n  zod: 4\.6\.7\n\nallowBuilds:\n  frida: true\n$/
  )
  assert.equal(packageJson.scripts.setup, 'node scripts/setup.mjs')
  const setupScript = fs.readFileSync(path.join(ROOT, 'scripts', 'setup.mjs'), 'utf8')
  assert.ok(setupScript.indexOf('const releaseSource =') < setupScript.indexOf('await installGhidra()'))
  assert.ok(setupScript.indexOf('await installGhidra()') < setupScript.indexOf('build-vendor-overrides.mjs'))
  assert.ok(setupScript.indexOf('build-vendor-overrides.mjs') < setupScript.indexOf('["install", "--frozen-lockfile"]'))
  assert.match(setupScript, /verifyReleaseSourceManifest/)

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'overrides', 'manifest.json'), 'utf8'))
  assert.equal(manifest.temporary, true)
  assert.equal(manifest.packages.jose.version, '6.2.13')
  assert.equal(manifest.packages.jose.commit, '316b7f2cb41b8377515d9cc2e81e03f8e50ee935')
  assert.equal(manifest.packages['fast-uri'].version, '3.1.9')
  assert.equal(manifest.packages['fast-uri'].commit, '0def70338a0fa2f12a10c83ae8eafc2139ae9a07')

  const gitmodules = fs.readFileSync(path.join(ROOT, '.gitmodules'), 'utf8')
  assert.match(gitmodules, /# jose v6\.2\.13 @ 316b7f2cb41b8377515d9cc2e81e03f8e50ee935/)
  assert.match(gitmodules, /# fast-uri v3\.1\.9 @ 0def70338a0fa2f12a10c83ae8eafc2139ae9a07/)

  const dockerfile = fs.readFileSync(path.join(ROOT, 'vendor', 'overrides', 'Dockerfile'), 'utf8')
  assert.match(dockerfile, /FROM \$\{NODE_IMAGE\} AS jose-builder/)
  assert.match(dockerfile, /--mount=type=secret,id=npmrc/)
  assert.match(dockerfile, /FROM scratch AS package-export/)

  const builder = fs.readFileSync(path.join(ROOT, 'scripts', 'build-vendor-overrides.mjs'), 'utf8')
  assert.match(builder, /"buildx",\s*\n\s*"build"/)
  assert.doesNotMatch(builder, /run\("npm"/)

  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')
  assert.match(gitignore, /^vendor\/overrides\/packages\/$/m)
  assert.match(gitignore, /^workspaces\/$/m, 'Expected workspaces/ to be gitignored so RE artifacts are never committed')
})

test('Pi build uses a separate exact audit overlay without modifying the submodule', async () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'overrides', 'pi-audit.json'), 'utf8'))
  assert.deepEqual(config.source, {
    package: '@earendil-works/pi-coding-agent',
    version: '1.4.0',
    commit: 'cae8d69e572e038d584c881efd1818e40571fb7c',
    submodule: 'vendor/pi'
  })
  assert.equal(config.expected_lock_versions['node_modules/vitest'], '4.1.12')
  assert.equal(config.expected_lock_versions['node_modules/vite'], '8.3.4')
  assert.equal(config.expected_lock_versions['node_modules/undici'], '8.12.3')
  assert.equal(config.overrides.vite, '8.3.4')
  assert.equal(config.overrides['@cloudflare/vitest-plugin'].zod, '4.6.7')
  assert.equal(config.overrides.ajv['fast-uri'], 'file:vendor/overrides/packages/fast-uri')
  assert.deepEqual(config.exclude_from_runtime_build.devDependencies, ['@anthropic-ai/sandbox-runtime'])
  assert.deepEqual(config.exclude_from_runtime_build.workspaces, [
    'packages/coding-agent/examples/extensions/sandbox',
    'packages/coding-agent/examples/extensions/gondolin'
  ])
  assert.deepEqual(config.allowed_audit_findings, {})

  const gitmodules = fs.readFileSync(path.join(ROOT, '.gitmodules'), 'utf8')
  assert.match(
    gitmodules,
    /# @earendil-works\/pi-coding-agent v1\.4\.0 @ cae8d69e572e038d584c881efd1818e40571fb7c/
  )

  const builder = fs.readFileSync(path.join(ROOT, 'scripts', 'build-pi-overlay.mjs'), 'utf8')
  assert.match(builder, /fs\.cpSync\(sourceRoot, outputRoot/)
  assert.match(builder, /fs\.rmSync\(path\.join\(outputRoot, "package-lock\.json"\)/)
  assert.match(builder, /\["run", "build:offline"\]/)
  assert.match(builder, /sendUserMessage\(content, options\): Promise<void>/)
  assert.match(builder, /throw err;/)
  assert.match(builder, /WOODCHIPPER_RELEASE_SOURCE/)
  assert.match(builder, /verifyReleaseSourceManifest\(ROOT\)/)
  assert.match(builder, /writePiOverlayStamp\(ROOT\)/)
  assert.doesNotMatch(builder, /npm_config_replace_registry_host/)
  assert.doesNotMatch(builder, /writeFileSync\([^\n]*vendor["', ]+pi/)

  const { normalizeTarballUrl } = await import(path.join(ROOT, 'scripts', 'build-pi-overlay.mjs'))
  assert.equal(
    normalizeTarballUrl(
      'https://1es-public.pkgs.visualstudio.com/_packaging/npm-public/npm/registry/minimatch/-/minimatch-10.2.6.tgz',
      'https://packagefeedproxy.microsoft.io/npm/'
    ),
    'https://packagefeedproxy.microsoft.io/npm/minimatch/-/minimatch-10.2.6.tgz'
  )
  assert.equal(
    normalizeTarballUrl(
      'https://packagefeedproxy.microsoft.io/npm/1es-public/_packaging/npm-public/npm/registry/minimatch/-/minimatch-10.2.6.tgz',
      'https://packagefeedproxy.microsoft.io/npm/'
    ),
    'https://packagefeedproxy.microsoft.io/npm/minimatch/-/minimatch-10.2.6.tgz'
  )

  const releaseWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
  assert.doesNotMatch(releaseWorkflow, /build-pi-overlay\.mjs/)
  assert.match(releaseWorkflow, /setup\.mjs --write-release-manifest RELEASE_SOURCE\.json/)
  assert.match(releaseWorkflow, /vendor\/rea vendor\/rea-prompts vendor\/pi/)
  assert.match(releaseWorkflow, /vendor\/overrides\/packages/)
  assert.doesNotMatch(releaseWorkflow, /environment:\s*release/)

  const launcher = fs.readFileSync(path.join(ROOT, 'bin', 'woodchipper.mjs'), 'utf8')
  assert.ok(launcher.indexOf('".woodchipper",\n\t\t"pi"') < launcher.indexOf('"vendor", "pi"'))
})

test('vendored upstream files and manifest are present', () => {
  const manifestPath = path.join(ROOT, 'vendor', 'MANIFEST.json')
  assert.ok(fs.existsSync(manifestPath))
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.upstreams.rea.package, 'rea-agents@6.7.0')
  assert.equal(manifest.upstreams.gliner_runner.package, '@gliner-runner/onnx-runner@0.4.0')
  assert.equal(manifest.upstreams.gliner_runner.default_model, 'decide-340m')
  assert.ok(fs.existsSync(path.join(ROOT, 'vendor', 'gliner-runner', 'packages', 'onnx-runner', 'package.json')))
  assert.ok(fs.existsSync(path.join(ROOT, 'vendor', 'rea-prompts', 'README.md')))
  assert.ok(fs.existsSync(path.join(ROOT, 'vendor', 'rea', 'contracts', 'toolContracts.ts')))
  assert.ok(fs.existsSync(path.join(ROOT, 'vendor', 'rea', 'skills', 'reverse-engineer-anything', 'SKILL.md')))
})

test('REA 6.7.0 tool contracts align with HIGH_VOLUME_REA_TOOLS, skills, playbooks, and workflows', async () => {
  const { TOOL_CONTRACTS } = await import(path.join(ROOT, 'node_modules', 'rea-agents', 'dist', 'contracts', 'toolContracts.js'))
  const { HIGH_VOLUME_REA_TOOLS } = await import(path.join(ROOT, '.pi', 'extensions', 'woodchipper-rea.ts'))

  const validReaTools = new Set(TOOL_CONTRACTS.map((c) => c.name))
  assert.equal(validReaTools.size, 207)

  const detailCapableTools = TOOL_CONTRACTS
    .filter((c) => Boolean(c.inputSchema?.shape && 'detail' in c.inputSchema.shape))
    .map((c) => c.name)

  assert.equal(detailCapableTools.length, 14)
  for (const toolName of detailCapableTools) {
    assert.ok(HIGH_VOLUME_REA_TOOLS.has(toolName), `Expected HIGH_VOLUME_REA_TOOLS to contain ${toolName}`)
  }
  for (const toolName of HIGH_VOLUME_REA_TOOLS) {
    assert.ok(validReaTools.has(toolName), `Expected ${toolName} to exist in rea-agents@6.7.0 TOOL_CONTRACTS`)
  }

  const forbiddenRemovedTools = [
    'inspect_desktop_application',
    'open_bundle_resources',
    'inspect_elf_notes',
    'inspect_byte_entropy',
    'inspect_il2cpp_metadata',
    'inspect_gpu_code_objects',
    'inspect_model_artifact',
    'match_native_functions',
    'diff_binaries'
  ]

  const filesToScan = [
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'CLAUDE.md'),
    path.join(ROOT, 'AGENTS.md'),
    path.join(ROOT, '.pi', 'SYSTEM.md'),
    path.join(ROOT, '.pi', 'extensions', 'woodchipper-rea.ts'),
    path.join(ROOT, '.pi', 'extensions', 'lib', 'triage.ts'),
    ...EXPECTED_SKILLS.map((s) => path.join(ROOT, 'skills', s, 'SKILL.md')),
    ...EXPECTED_WORKFLOWS.map((w) => path.join(ROOT, '.claude', 'workflows', w)),
    path.join(ROOT, 'playbooks', 'triage-and-feature-trace.md'),
    path.join(ROOT, 'playbooks', 'clean-room-and-porting.md'),
    path.join(ROOT, 'playbooks', 'security-and-vr.md'),
    path.join(ROOT, 'playbooks', 'firmware-and-protocols.md')
  ]

  for (const filePath of filesToScan) {
    const text = fs.readFileSync(filePath, 'utf8')
    for (const bad of forbiddenRemovedTools) {
      assert.equal(
        text.includes(bad),
        false,
        `Non-existent REA 6.7.0 tool '${bad}' must not appear in ${path.relative(ROOT, filePath)}`
      )
    }
  }
})

test('documentation site has pinned dependencies, examples, and a Pages workflow', () => {
  const sitePackage = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'package.json'), 'utf8'))
  assert.equal(sitePackage.dependencies.astro, '7.3.8')
  assert.equal(sitePackage.dependencies['@astrojs/starlight'], '0.42.6')

  for (const rel of [
    'site/src/pages/index.astro',
    'site/src/content/docs/start.md',
    'site/src/content/docs/what-it-does.md',
    'site/src/content/docs/examples/triage.md',
    'site/src/content/docs/examples/feature-trace.md',
    'site/src/content/docs/examples/clean-room-spec.md',
    'site/src/content/docs/examples/security-audit.md',
    'site/src/content/docs/examples/version-diff.md',
    'site/src/content/docs/examples/firmware.md'
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing ${rel}`)
  }

  const config = fs.readFileSync(path.join(ROOT, 'site', 'astro.config.mjs'), 'utf8')
  assert.match(config, /"\/woodchipper\/"/)
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'site.yml'), 'utf8')
  assert.match(workflow, /actions\/configure-pages@[0-9a-f]{40}/)
  assert.match(workflow, /actions\/deploy-pages@[0-9a-f]{40}/)
})

test('supply chain, CodeQL language picker, Dependabot, and Homebrew formula renderer are configured', async () => {
  const { languagesFor, readPathsIgnore } = await import(path.join(ROOT, 'scripts', 'codeql-languages.mjs'))
  const { parseSums, renderFormula } = await import(path.join(ROOT, 'scripts', 'render-homebrew-formula.mjs'))

  const codeqlYaml = fs.readFileSync(path.join(ROOT, '.github', 'codeql', 'codeql-config.yml'), 'utf8')
  const ignore = readPathsIgnore(codeqlYaml)
  assert.deepEqual(languagesFor(['docs/README.md', 'tests/pi-flow.test.mjs', 'vendor/pi/index.ts'], ignore), [])
  assert.deepEqual(languagesFor(['.github/workflows/ci.yml'], ignore), ['actions'])
  assert.deepEqual(languagesFor(['.pi/extensions/pi-flow.ts'], ignore), ['javascript-typescript'])

  const template = fs.readFileSync(path.join(ROOT, 'packaging', 'homebrew', 'woodchipper.rb'), 'utf8')
  const sums = parseSums(`${'a'.repeat(64)}  woodchipper-v1.0.0.tar.gz\n`)
  const rendered = renderFormula({ template, version: '1.0.0', digests: sums })
  assert.match(rendered, /url "https:\/\/github\.com\/stuffbucket\/woodchipper\/releases\/download\/v1\.0\.0\/woodchipper-v1\.0\.0\.tar\.gz"/)
  assert.match(rendered, new RegExp(`sha256 "${'a'.repeat(64)}"`))
  assert.match(rendered, /libexec\.install buildpath\.children/)
  assert.match(rendered, /libexec\.install buildpath\/"\.pi", buildpath\/"\.claude", buildpath\/"\.claude-plugin"/)
  assert.match(rendered, /assert_path_exists libexec\/"\.pi\/SYSTEM\.md"/)
  assert.match(rendered, /depends_on "pnpm" => :build/)
  assert.match(rendered, /depends_on "openjdk@21"/)
  assert.match(rendered, /resource "ghidra"/)
  assert.match(rendered, /ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db/)
  assert.match(rendered, /scripts\/install-ghidra\.mjs/)
  assert.match(rendered, /scripts\/build-pi-overlay\.mjs/)

  const dependabot = fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8')
  assert.match(dependabot, /package-ecosystem: github-actions/)
  assert.match(dependabot, /package-ecosystem: npm/)
  assert.match(dependabot, /default-days: 14/)
})

