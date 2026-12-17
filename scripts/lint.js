const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const files = [
  "server.js",
  "src/app.js",
  "src/validation.js",
  "js/account.js",
  "js/upright.js",
  "scripts/build.js",
  "scripts/lint.js"
];

for (const file of files) {
  if (!fs.existsSync(path.join(root, file))) continue;
  const result = spawnSync(process.execPath, ["--check", path.join(root, file)], {
    stdio: "inherit"
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log("JavaScript syntax checks passed.");
