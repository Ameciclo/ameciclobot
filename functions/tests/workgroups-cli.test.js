const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

test("CLI é offline/dry-run e não imprime metadados nem modifica export", () => {
  const script = path.join(__dirname, "../scripts/plan-workgroup-migration.js");
  const fixture = path.join(__dirname, "fixtures/workgroups.json");
  const before = fs.readFileSync(fixture, "utf8");
  const result = spawnSync(process.execPath, [script, "--firebase-export", fixture], {encoding: "utf8"});
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.proposals[0].missing, {});
  assert.ok(plan.proposals[0].conflicts.includes("chatId"));
  assert.ok(!result.stdout.includes("DO_NOT_PRINT_METADATA"));
  assert.equal(fs.readFileSync(fixture, "utf8"), before);
});

test("CLI não tem modo apply ou escrita implícita", () => {
  const result = spawnSync(process.execPath,
      [path.join(__dirname, "../scripts/plan-workgroup-migration.js"), "--apply"],
      {encoding: "utf8"});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Uso:/);
  assert.equal(result.stdout, "");
});
