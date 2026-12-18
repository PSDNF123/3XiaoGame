import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--")) {
      out[k.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

function semverToCode(ver) {
  const parts = String(ver || "1.0.0")
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const [maj = 1, min = 0, pat = 0] = parts;
  return maj * 10000 + min * 100 + pat;
}

const args = parseArgs(process.argv.slice(2));
const pkgPath = path.join(ROOT, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

const version = String(args.version || pkg.version || "1.0.0").replace(/^v/i, "");
const versionCode = Number(args["version-code"]) || semverToCode(version);
const repoArg = args.repo || "";
const branchArg = args.branch || "";

// 1. Update package.json
pkg.version = version;
pkg.versionCode = versionCode;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");

// 2. Update www/app-meta.js
const metaPath = path.join(ROOT, "www", "app-meta.js");
let metaSrc = fs.readFileSync(metaPath, "utf8");
metaSrc = metaSrc.replace(/version:\s*"[^"]*"/, `version: "${version}"`);
metaSrc = metaSrc.replace(/versionCode:\s*\d+/, `versionCode: ${versionCode}`);
if (repoArg && repoArg.includes("/")) {
  const [owner, repo] = repoArg.split("/");
  metaSrc = metaSrc.replace(/githubOwner:\s*"[^"]*"/, `githubOwner: "${owner}"`);
  metaSrc = metaSrc.replace(/githubRepo:\s*"[^"]*"/, `githubRepo: "${repo}"`);
}
if (branchArg) {
  metaSrc = metaSrc.replace(/githubBranch:\s*"[^"]*"/, `githubBranch: "${branchArg}"`);
}
fs.writeFileSync(metaPath, metaSrc, "utf8");

// 3. Update android/app/build.gradle
const gradlePath = path.join(ROOT, "android", "app", "build.gradle");
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, "utf8");
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
  fs.writeFileSync(gradlePath, gradle, "utf8");
}

console.log(`Synced version -> v${version} (versionCode=${versionCode})${repoArg ? ` repo=${repoArg}` : ""}`);
