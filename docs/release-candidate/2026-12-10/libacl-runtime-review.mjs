import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
const candidates = ["/usr/local/bin/node", "/usr/bin/ls", "/usr/bin/cp", "/usr/bin/chmod", "/usr/bin/chown", "/usr/bin/passwd", "/usr/bin/su", "/usr/bin/mount"];
const linkage = Object.fromEntries(candidates.map(path => {
  const result = spawnSync("ldd", [path], { encoding: "utf8" });
  return [path, { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim(), libacl: /libacl/.test(result.stdout) }];
}));
const setuid = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(path);
    else {
      const st = statSync(path);
      if (st.mode & 0o4000) setuid.push({ path, mode: (st.mode & 0o7777).toString(8), uid: st.uid, libacl: linkage[path]?.libacl ?? null });
    }
  }
}
for (const dir of ["/usr/bin", "/usr/sbin", "/bin", "/sbin"]) try { walk(dir); } catch {}
const packageFiles = spawnSync("dpkg-query", ["-L", "libacl1"], { encoding: "utf8" });
console.log(JSON.stringify({ package: spawnSync("dpkg-query", ["-W", "-f=${binary:Package} ${Version}\\n", "libacl1"], { encoding: "utf8" }).stdout.trim(), package_files: packageFiles.stdout.trim().split("\n"), linkage, setuid: setuid.sort((a,b) => a.path.localeCompare(b.path)) }, null, 2));
