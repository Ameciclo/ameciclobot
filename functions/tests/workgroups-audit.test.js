const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function filesIn(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const name = path.join(directory, entry.name);
    return entry.isDirectory() ? filesIn(name) : [name];
  });
}

test("nenhum consumidor (inclusive arquivados) importa JSON estático", () => {
  for (const file of filesIn(path.join(__dirname, "../src")).filter(name => name.endsWith(".ts"))) {
    assert.ok(!fs.readFileSync(file, "utf8").includes("workgroupsfolders.json"), file);
  }
});

test("todos os getWorkgroupConfig de consumidores são aguardados", () => {
  for (const file of filesIn(path.join(__dirname, "../src")).filter(name => name.endsWith(".ts"))) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === "getWorkgroupConfig") {
        assert.ok(ts.isAwaitExpression(node.parent), `${file}: ${node.getText(source)}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
});
