// Offline e somente dry-run. Recebe export APENAS de /workgroups (não do banco inteiro).
const fs = require("node:fs");
const path = require("node:path");
const {planWorkgroupMigration} = require("../lib/services/workgroupMigration");

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--firebase-export") {
  console.error("Uso: npm run workgroups:plan -- --firebase-export /caminho/workgroups.json");
  process.exitCode = 1;
} else {
  try {
    const legacy = JSON.parse(fs.readFileSync(
        path.join(__dirname, "../src/credentials/workgroupsfolders.json"), "utf8"));
    const current = JSON.parse(fs.readFileSync(args[1], "utf8"));
    const plan = planWorkgroupMigration(legacy, current);
    // Apenas campos permitidos da proposta, nunca dump de metadados/credenciais.
    console.log(JSON.stringify({dryRun: true, ...plan}, null, 2));
  } catch {
    console.error("Falha ao ler/validar os arquivos. Nenhum dado foi alterado.");
    process.exitCode = 1;
  }
}
