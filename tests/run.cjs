const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

for (const file of fs
  .readdirSync("tests")
  .filter((file) => file.endsWith(".test.js"))) {
  const result = spawnSync(
    process.execPath,
    ["--experimental-vm-modules", `tests/${file}`],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const audio = spawnSync(process.execPath, ["--test", "server/audio.test.cjs"], {
  stdio: "inherit",
});
if (audio.error) throw audio.error;
if (audio.status !== 0) process.exit(audio.status || 1);
