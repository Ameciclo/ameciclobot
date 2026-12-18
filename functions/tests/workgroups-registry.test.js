const {test} = require("node:test");
const assert = require("node:assert/strict");
const {WorkgroupRegistry, normalizeWorkgroups, isDriveWorkgroup} =
  require("../lib/services/workgroupRegistry");
const {planWorkgroupMigration} = require("../lib/services/workgroupMigration");

const group = (chatId = "-1001", extra = {}) => ({
  chatId, folderId: "institutional_root", ...extra,
});

test("normaliza contrato, preserva firebaseKey e oculto não desativa Drive", () => {
  const groups = normalizeWorkgroups({
    Coordenacao: group("-1001", {labels: {oculto: true, financeiro: false}}),
    Financeiro: group("-1002", {title: "Finanças", driveEnabled: false}),
    SemPasta: {chatId: "-1003", title: ""},
  }, () => assert.fail("diagnóstico inesperado"));
  assert.deepEqual(groups[0], {
    value: "-1001", label: "Coordenacao", firebaseKey: "Coordenacao",
    folderId: "institutional_root", labels: {oculto: true, financeiro: false},
  });
  assert.equal(isDriveWorkgroup(groups[0]), true);
  assert.equal(isDriveWorkgroup(groups[1]), false);
  assert.equal(isDriveWorkgroup(groups[2]), false);
  assert.equal(groups[2].label, "SemPasta");
});

test("ausência não libera JSON; inválidos e duplicatas (inclusive desativados) são rejeitados", () => {
  assert.deepEqual(normalizeWorkgroups(null, () => {}), []);
  const diagnostics = [];
  const result = normalizeWorkgroups({
    A: group(), B: group("-1001", {driveEnabled: false}),
    C: group("-1002", {driveEnabled: "false"}),
    D: group(1003), E: group("-1004", {folderId: "../folder"}),
    F: group("-1005", {labels: {oculto: "true"}}),
    G: "-1006", H: group("-1007", {folderUrl: "https://evil.invalid/folder"}),
    I: group("-1008"), J: group(" -01008 "),
    K: group("-1009", {folderUrl: "https://drive.google.com/drive/folders/another_root"}),
  }, (code, keys) => diagnostics.push({code, keys}));
  assert.deepEqual(result, []);
  assert.ok(diagnostics.some(item => item.code === "DUPLICATE_CHAT_ID"));
  assert.throws(() => normalizeWorkgroups([], () => {}), /INVALID_ROOT/);
});

test("chat novo sem deploy; TTL 60s e invalidação rejeitam chat antigo/removido", async () => {
  let now = 0;
  let data = {Coordenacao: group()};
  let reads = 0;
  const registry = new WorkgroupRegistry(async () => {
    reads++;
    return data;
  }, () => {}, () => now);
  assert.equal((await registry.byChatId(-1001)).firebaseKey, "Coordenacao");
  data = {Coordenacao: group("-2001")};
  now = 59_999;
  assert.ok(await registry.byChatId(-1001));
  assert.equal(await registry.byChatId(-2001), undefined);
  now = 60_000;
  assert.equal(await registry.byChatId(-1001), undefined);
  assert.equal((await registry.byChatId(-2001)).folderId, "institutional_root");
  assert.equal(reads, 2);
  data = {};
  registry.invalidate();
  assert.equal(await registry.byChatId(-2001), undefined);
});

test("desativação após TTL mantém chat cadastrado mas nunca libera Drive", async () => {
  let now = 0;
  let data = {GT: group()};
  const registry = new WorkgroupRegistry(async () => data, () => {}, () => now);
  assert.ok(isDriveWorkgroup(await registry.byChatId("-1001")));
  data = {GT: group("-1001", {driveEnabled: false})};
  now = 60_000;
  assert.equal(isDriveWorkgroup(await registry.byChatId("-1001")), false);
});

test("Firebase indisponível não usa cache expirado nem fallback, e recupera depois", async () => {
  let now = 0;
  let unavailable = false;
  const logs = [];
  const registry = new WorkgroupRegistry(async () => {
    if (unavailable) throw new Error("token=SEGREDO");
    return {GT: group()};
  }, (...args) => logs.push(args), () => now);
  await registry.list();
  now = 60_000;
  unavailable = true;
  await assert.rejects(registry.byChatId("-1001"), /^Error: WORKGROUPS_UNAVAILABLE$/);
  await assert.rejects(registry.list(), /WORKGROUPS_UNAVAILABLE/);
  assert.ok(!JSON.stringify(logs).includes("SEGREDO"));
  unavailable = false;
  assert.ok(await registry.byChatId("-1001"));
});

test("nome por chave/título é inequívoco; não escolhe primeiro registro ambíguo", async () => {
  const logs = [];
  const registry = new WorkgroupRegistry(async () => ({
    Financeiro: group("-1001", {title: "Finanças"}),
    Outro: group("-1002", {title: "Financeiro"}),
  }), (...args) => logs.push(args));
  assert.equal(await registry.byName("financeiro"), undefined);
  assert.equal((await registry.byName("FINANÇAS")).value, "-1001");
  assert.equal(logs[0][0], "AMBIGUOUS_NAME");
});

test("invalidação durante leitura compartilhada não reautoriza configuração antiga", async () => {
  let complete;
  let calls = 0;
  const registry = new WorkgroupRegistry(() => {
    calls++;
    return calls === 1 ? new Promise(resolve => {
      complete = resolve;
    }) : Promise.resolve({GT: group("-2001")});
  }, () => {});
  const first = registry.byChatId("-1001");
  const second = registry.byChatId("-1001");
  registry.invalidate();
  complete({GT: group()});
  assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
  assert.equal((await registry.byChatId("-2001")).value, "-2001");
  assert.equal(calls, 2);
});

test("planejamento só completa ausentes; nunca substitui chat/pasta/labels/metadados", () => {
  const legacy = [{
    value: "-1001", label: "Coordenacao", folderId: "old_root",
    folderUrl: "https://drive.google.com/drive/folders/old_root",
  }];
  const current = {Coordenacao: {
    chatId: "-2001", folderId: "new_root", driveEnabled: false,
    labels: {oculto: true}, description: "preservar",
  }};
  const before = JSON.stringify(current);
  const plan = planWorkgroupMigration(legacy, current);
  assert.deepEqual(plan.proposals[0].missing, {title: "Coordenacao"});
  assert.deepEqual(plan.proposals[0].conflicts.sort(), ["chatId", "folderId", "folderUrl"]);
  assert.equal(JSON.stringify(current), before);
  assert.deepEqual(planWorkgroupMigration(legacy, {}).proposals, []);
});

test("planejamento detecta cadastro legado não estruturado e chat duplicado", () => {
  const legacy = [{value: "-1001", label: "GT", folderId: "root"}];
  assert.deepEqual(planWorkgroupMigration(legacy, {GT: "-1001"}).proposals, []);
  assert.deepEqual(planWorkgroupMigration(legacy, {
    GT: {title: "GT"}, Outro: group("-1001"),
  }).proposals, []);
});
