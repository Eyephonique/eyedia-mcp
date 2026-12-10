// Isolated acceptance helper. It creates and removes only uniquely named test volumes.
// It uses the SQLite online backup API against a live app container and synthetic fixture data.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const image = process.argv[2] ?? "eyedia-mcp:rc-20261210";
const name = `eyedia-rc-sqlite-${process.pid}`;
const sourceVolume = `${name}-source`;
const restoreVolume = `${name}-restore`;
// Match the existing synthetic seed fixture's fixed owner keys.
const ownerKey = "container-test-owner";
const otherKey = "container-test-other-owner";
const env = ["-e", `API_KEYS=${ownerKey},${otherKey}`, "-e", "PAGESPEED_API_KEY=rc-synthetic-provider"];
const hardening = ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16777216"];
const results = [];

function run(args, input) {
  const p = spawnSync("docker", args, { input, encoding: "utf8", timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
  if (p.status !== 0) throw new Error(`docker ${args[0]} failed: ${p.stderr || p.stdout}`);
  return p.stdout.trim();
}
function jsonLast(s) { return JSON.parse(s.trim().split("\n").at(-1)); }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function start(nameSuffix, volume) {
  const container = `${name}-${nameSuffix}`;
  run(["run", "-d", "--name", container, ...hardening, "--mount", `type=volume,source=${volume},target=/app/data`, ...env, "--health-interval=1s", "--health-start-period=0s", image]);
  let healthy = false;
  for (let i = 0; i < 50; i++) {
    if (run(["inspect", "--format", "{{.State.Health.Status}}", container]) === "healthy") { healthy = true; break; }
    await pause(250);
  }
  assert.ok(healthy, `healthcheck ${nameSuffix}`);
  return container;
}

try {
  run(["volume", "create", "--label", "eyedia.test=release-candidate-sqlite", sourceVolume]);
  run(["volume", "create", "--label", "eyedia.test=release-candidate-sqlite", restoreVolume]);

  const fixture = run(["run", "--rm", "-i", "--name", `${name}-seed`, ...hardening, "--mount", `type=volume,source=${sourceVolume},target=/app/data`, ...env, "--entrypoint", "node", image, "--input-type=module"], readFileSync(new URL("../../../docker/seed-pagespeed.mjs", import.meta.url), "utf8"));
  const seeded = jsonLast(fixture);
  results.push({ fixture: "synthetic", report_id: seeded.report_id });

  const live = await start("live", sourceVolume);
  const backupScript = `
    import assert from "node:assert/strict";
    import { chmodSync, statSync } from "node:fs";
    import { DatabaseSync, backup } from "node:sqlite";
    const sourcePath = "/app/data/pagespeed.sqlite";
    const backupPath = "/app/data/rc-backup.sqlite";
    const source = new DatabaseSync(sourcePath, { readOnly: true });
    await backup(source, backupPath);
    source.close();
    chmodSync(backupPath, 0o600);
    const db = new DatabaseSync(backupPath, { readOnly: true });
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(Number(db.prepare("SELECT count(*) AS n FROM pagespeed_reports").get().n), 1);
    db.close();
    const st = statSync(backupPath);
    assert.equal(st.mode & 0o777, 0o600);
    console.log(JSON.stringify({ method: "node:sqlite backup() online backup", integrity: "ok", reports: 1, backup_mode: (st.mode & 0o777).toString(8), app_running: true }));
  `;
  const backup = jsonLast(run(["exec", "-i", live, "node", "--input-type=module"], backupScript));
  results.push({ online_backup: backup });
  run(["stop", "--time", "25", live]);
  const liveState = JSON.parse(run(["inspect", "--format", "{{json .State}}", live]));
  assert.equal(liveState.ExitCode, 0);
  run(["rm", live]);
  results.push({ source_shutdown_exit: liveState.ExitCode });

  const restoreScript = `
    import assert from "node:assert/strict";
    import { chmodSync, copyFileSync, statSync } from "node:fs";
    import { createHash } from "node:crypto";
    import { DatabaseSync } from "node:sqlite";
    const source = "/source/rc-backup.sqlite";
    const destination = "/app/data/pagespeed.sqlite";
    copyFileSync(source, destination);
    chmodSync(destination, 0o600);
    const db = new DatabaseSync(destination, { readOnly: true });
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    const owner = createHash("sha256").update("container-test-owner").digest("hex");
    const other = createHash("sha256").update("container-test-other-owner").digest("hex");
    const report = db.prepare("SELECT id, owner_id FROM pagespeed_reports").get();
    assert.equal(report.owner_id, owner);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pagespeed_reports WHERE owner_id = ?").get(other).n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pagespeed_daily_quota").get().n, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pagespeed_rate_limits WHERE owner_id = ?").get(owner).n, 1);
    const permissions = statSync(destination);
    assert.equal(permissions.uid, process.getuid());
    assert.equal(permissions.mode & 0o777, 0o600);
    db.close();
    console.log(JSON.stringify({ integrity: "ok", report_id: report.id, owner_isolation: "passed", quotas: "passed", uid: permissions.uid, mode: (permissions.mode & 0o777).toString(8) }));
  `;
  const restored = jsonLast(run(["run", "--rm", "-i", "--name", `${name}-restore`, ...hardening, "--mount", `type=volume,source=${sourceVolume},target=/source,readonly`, "--mount", `type=volume,source=${restoreVolume},target=/app/data`, "--entrypoint", "node", image, "--input-type=module"], restoreScript));
  assert.equal(restored.report_id, seeded.report_id);
  results.push({ restore: restored, separate_volume: true });

  const restoredApp = await start("restored-app", restoreVolume);
  const probe = jsonLast(run(["exec", "-i", restoredApp, "node", "--input-type=module"], readFileSync(new URL("../../../docker/probe-container.mjs", import.meta.url), "utf8")));
  assert.equal(probe.report_id, seeded.report_id);
  run(["stop", "--time", "25", restoredApp]);
  const restoredState = JSON.parse(run(["inspect", "--format", "{{json .State}}", restoredApp]));
  assert.equal(restoredState.ExitCode, 0);
  run(["rm", restoredApp]);
  results.push({ restored_app: "healthy", report_id: probe.report_id, shutdown_exit: restoredState.ExitCode, checks: probe.checks });

  writeFileSync(new URL("./sqlite-backup-restore.json", import.meta.url), JSON.stringify({ status: "passed", image, results }, null, 2) + "\n");
  console.log(JSON.stringify({ status: "passed", image, results }, null, 2));
} finally {
  for (const resource of [`${name}-live`, `${name}-restored-app`, `${name}-seed`, `${name}-restore`]) spawnSync("docker", ["rm", "-f", resource], { stdio: "ignore" });
  for (const volume of [sourceVolume, restoreVolume]) spawnSync("docker", ["volume", "rm", volume], { stdio: "ignore" });
}
