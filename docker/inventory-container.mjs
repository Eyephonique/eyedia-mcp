// Run via stdin in the final image; check installed files, not manifest declarations alone.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
const forbidden = new Set(["typescript", "tsx", "vitest", "vite", "tinypool", "@vitest/mocker"]);
const packages = [];
function scanModules(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.name.startsWith("@")) { scanModules(path); continue; }
    if (existsSync(`${path}/package.json`)) {
      const p = JSON.parse(readFileSync(`${path}/package.json`, "utf8"));
      assert.ok(!forbidden.has(p.name), `development package installed: ${p.name}`);
      packages.push({ name: p.name, version: p.version });
    }
    if (existsSync(`${path}/node_modules`)) scanModules(`${path}/node_modules`);
  }
}
scanModules("/app/node_modules");
function files(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]); }
const artifacts = files("/app/dist");
assert.ok(artifacts.includes("/app/dist/index.js"));
assert.ok(artifacts.every(p => p.endsWith(".js") && !p.includes(".test.") && !p.includes("test-helper")));
for (const path of ["/app/src", "/app/.env", "/app/.git", "/app/mcp-registry-key.pem", "/app/tsconfig.json", "/app/vitest.config.ts"]) assert.ok(!existsSync(path), `unexpected runtime file: ${path}`);
assert.notEqual(process.getuid(), 0);
assert.equal(statSync("/app/data").uid, process.getuid());
assert.equal(statSync("/app/data").mode & 0o777, 0o700);
const absentPackageManagers = ["npm", "npx", "corepack", "yarn", "yarnpkg"];
for (const name of absentPackageManagers) {
  const result = spawnSync(name, ["--version"], { encoding: "utf8" });
  assert.equal(result.error?.code, "ENOENT", `unexpected runtime command: ${name}`);
}
for (const path of ["/usr/local/lib/node_modules", "/opt/yarn-v1.22.22", "/usr/local/include/node"]) assert.ok(!existsSync(path), `unexpected package-manager/build content: ${path}`);
const os = spawnSync("dpkg-query", ["-W", "-f=${binary:Package}\\t${Version}\\n"], { encoding: "utf8" });
assert.equal(os.status, 0, os.stderr);
const certificates = readFileSync("/etc/ssl/certs/ca-certificates.crt", "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
assert.ok(certificates?.length > 100, "system CA bundle missing");
for (const certificate of certificates) new X509Certificate(certificate);
console.log(JSON.stringify({ node: process.version, runtime_versions: process.versions, uid: process.getuid(), artifacts, package_count: packages.length, packages: packages.sort((a,b) => a.name.localeCompare(b.name)), absent_package_managers: absentPackageManagers, system_ca_count: certificates.length, os_packages: os.stdout.trim().split("\n").map(line => { const [name, version] = line.split("\t"); return { name, version }; }), excluded_development_packages: [...forbidden] }, null, 2));
