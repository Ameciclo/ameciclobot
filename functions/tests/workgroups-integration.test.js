const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");

// Substituir apenas fronteiras externas. Os serviços/configuração, tempData,
// comandos, callbacks e scheduler abaixo são os módulos reais compilados.
let catalog;
let unavailable;
let moveFailure;
let shareFailure;
const values = new Map();
const calls = [];
const ref = rawPath => {
  const path = rawPath.replace(/^\/|\/$/g, "");
  return {
    async once() {
      if (unavailable && path === "workgroups") throw new Error("SEGREDO");
      return {val: () => path === "workgroups" ? catalog : values.get(path) || null};
    },
    async set(value) {
      values.set(path, value);
      calls.push(["set", path]);
    },
    async remove() {
      for (const key of values.keys()) {
        if (key === path || key.startsWith(path + "/")) values.delete(key);
      }
      calls.push(["remove", path]);
    },
    async transaction(update) {
      const isWorkgroup = path.startsWith("workgroups/");
      const key = isWorkgroup ? path.slice("workgroups/".length) : path;
      const read = () => isWorkgroup
        ? (Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : null)
        : (values.has(key) ? values.get(key) : null);
      const existing = read();
      const snapshot = value => ({
        exists: () => value !== null && value !== undefined,
        val: () => value ?? null,
      });
      // O SDK real chama o callback primeiro com o cache local vazio (null).
      let value = update(null);
      if (value === undefined) {
        return {committed: false, snapshot: snapshot(existing)};
      }
      if (existing !== null) {
        // O servidor rejeita o hash quando o nó já existe e reexecuta com o valor atual.
        const retried = update(existing);
        if (retried === undefined) {
          return {committed: false, snapshot: snapshot(existing)};
        }
        value = retried;
      }
      if (value === null) {
        return {committed: true, snapshot: snapshot(null)};
      }
      if (isWorkgroup) catalog[key] = value;
      else values.set(key, value);
      calls.push(["transaction", path]);
      return {committed: true, snapshot: snapshot(value)};
    },
  };
};

function mock(modulePath, exports) {
  const filename = require.resolve(modulePath);
  require.cache[filename] = {id: filename, filename, loaded: true, exports};
}
const create = async title => {
  calls.push(["create", title]);
  return {id: "created_file", documentId: "created_file"};
};
mock("../lib/config/firebaseInit", {admin: {database: () => ({ref})}});
mock("../lib/services/google", {
  createDocument: create, createSheet: create, createForm: create,
  createPresentation: create,
  listFolders: async folderId => {
    calls.push(["listFolders", folderId]);
    return folderId === "root" ? [{id: "child", name: "Subpasta"}] : [];
  },
  moveDocumentToFolder: async (...args) => {
    calls.push(["move", ...args]);
    if (moveFailure) throw moveFailure;
  },
  shareDocumentWithDomain: async (...args) => {
    calls.push(["share", ...args]);
    if (shareFailure) throw shareFailure;
  },
  copyFile: create,
  getFileMetadata: async () => ({name: "Documento - 2026.01.01 - Modelo"}),
  uploadInvoice: async () => {
    calls.push(["upload"]);
    return "https://drive.google.com/file/d/uploaded/view";
  },
});
mock("../lib/commands/pare_tudo", {isStopFlagSet: async () => false});
mock("../lib/scheduler/checkEvents", {
  checkEvents: async () => { calls.push(["checkEvents"]); },
});
mock("../lib/scheduler/checkPedidosInformacao", {
  checkPedidosInformacao: async () => { calls.push(["checkPedidos"]); },
});

const service = require("../lib/services/workgroupService");
const firebase = require("../lib/services/firebase");
const {handleFileCreation, novoArquivoCommand} = require("../lib/commands/novo_arquivo");
const {registerFolderNavigationCallbacks} = require("../lib/callbacks/folderNavigationCallback");
const {registerModeloUseCallback} = require("../lib/callbacks/modeloChooserCallback");
const {registerFolderChooserCallback} = require("../lib/callbacks/folderChooserCallback");
const {criarPastaCommand} = require("../lib/commands/criar_pasta");
const {atualizarWorkgroupsCommand} = require("../lib/commands/atualizar_workgroups");
const {updateFolderStructures} = require("../lib/scheduler/updateFolderStructures");
const {updateWorkgroupsInfo} = require("../lib/scheduler/updateWorkgroupsInfo");
const {runDailyScheduler} = require("../lib/scheduler/daily_scheduler_index");
const commands = new Map();
const actions = [];
const bot = {
  command: (name, handler) => commands.set(name, handler),
  action: (pattern, handler) => actions.push({pattern, handler}),
  telegram: {
    getChat: async () => ({title: "Coordenação", description: "Descrição"}),
    getChatMembersCount: async () => 3,
  },
};
novoArquivoCommand.register(bot);
criarPastaCommand.register(bot);
atualizarWorkgroupsCommand.register(bot);
registerFolderNavigationCallbacks(bot);
registerModeloUseCallback(bot);
registerFolderChooserCallback(bot);

function context(chatId = -1001) {
  const chat = {id: chatId, type: "supergroup"};
  const messages = [];
  return {
    chat, from: {id: 9876}, messages,
    callbackQuery: {message: {chat}},
    reply: async (text, extra) => messages.push({text, extra}),
    editMessageText: async (text, extra) => messages.push({text, extra}),
    answerCbQuery: async () => {},
    telegram: {},
  };
}
function webLink(ctx) {
  const buttons = ctx.messages.at(-1).extra.reply_markup.inline_keyboard.flat();
  const button = buttons.find(entry => entry.url && new URL(entry.url).pathname === "/google-drive");
  assert.ok(button, "botão do MiniApp não encontrado");
  return button.url;
}
function buttonUrls(ctx) {
  return ctx.messages.at(-1).extra.reply_markup.inline_keyboard.flat()
    .map(button => button.url)
    .filter(Boolean);
}
async function action(data, ctx) {
  const found = actions.find(entry => entry.pattern instanceof RegExp && entry.pattern.test(data));
  assert.ok(found, data);
  ctx.match = data.match(found.pattern);
  await found.handler(ctx);
}
function cacheLevel(chatId, folderId, children = {}) {
  values.set(`folders/workgroup_${chatId}/levels/${folderId}`, {
    name: folderId, children, lastUpdate: new Date().toISOString(),
  });
}

beforeEach(() => {
  catalog = {Coordenacao: {
    chatId: "-1001", title: "Coordenação", folderId: "root", labels: {oculto: true},
  }};
  unavailable = false;
  moveFailure = null;
  shareFailure = null;
  values.clear();
  calls.length = 0;
  service.invalidateWorkgroupConfigCache();
  cacheLevel("-1001", "root", {child: {id: "child", name: "Subpasta"}});
  cacheLevel("-1001", "child");
});

test("criação dos quatro tipos registra pendência, compartilha, move e exibe botões/links", async () => {
  const documentPaths = {
    documento: "document/d/created_file/edit",
    planilha: "spreadsheets/d/created_file/edit",
    apresentacao: "presentation/d/created_file/edit",
    formulario: "forms/d/created_file/edit",
  };
  const documentLabels = {
    documento: "Documento",
    planilha: "Planilha",
    apresentacao: "Apresentação",
    formulario: "Formulário",
  };
  for (const type of ["documento", "planilha", "apresentacao", "formulario"]) {
    values.delete("drive_pending_moves/created_file");
    calls.length = 0;
    const ctx = context();
    await handleFileCreation(ctx, type, "Título & ação?");
    const message = ctx.messages.at(-1);
    assert.match(message.text, /Arquivo criado e salvo na raiz do GT!/);
    assert.match(message.text, /escolher uma subpasta ou manter na raiz do GT/);
    assert.doesNotMatch(message.text, /salvar o arquivo/i);
    assert.ok(message.text.includes("Título & ação?"));
    const url = new URL(webLink(ctx));
    assert.equal(url.pathname, "/google-drive");
    assert.equal(url.searchParams.get("mode"), "select");
    assert.equal(url.searchParams.get("group"), "-1001");
    assert.equal(url.searchParams.get("documentId"), "created_file");
    assert.equal(url.searchParams.get("documentType"), type);
    assert.ok(url.searchParams.get("documentTitle").endsWith("Título & ação?"));
    const buttons = message.extra.reply_markup.inline_keyboard.flat();
    assert.deepEqual(buttons.map(button => button.text), [
      "Escolher subpasta no MiniApp",
      "Abrir documento",
      "Abrir pasta do GT",
    ]);
    const urls = buttonUrls(ctx);
    assert.ok(urls.includes(`https://docs.google.com/${documentPaths[type]}`), type);
    assert.ok(urls.includes("https://drive.google.com/drive/folders/root"));
    assert.ok(calls.some(call => call[0] === "share" && call[1] === "created_file"));
    assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));

    const pending = values.get("drive_pending_moves/created_file");
    assert.deepEqual(Object.keys(pending).sort(), [
      "createdAt", "createdBy", "destinationFolderId", "documentId",
      "documentType", "status", "title", "url", "workgroupId",
    ]);
    assert.equal(pending.documentId, "created_file");
    assert.ok(pending.title.startsWith(`${documentLabels[type]} - `));
    assert.ok(pending.title.endsWith("Título & ação?"));
    assert.equal(pending.documentType, type);
    assert.equal(pending.url, `https://docs.google.com/${documentPaths[type]}`);
    assert.equal(pending.workgroupId, "Coordenacao");
    assert.equal(pending.destinationFolderId, "root");
    assert.equal(pending.createdBy, "9876");
    assert.equal(pending.status, "created");
    assert.equal(new Date(pending.createdAt).toISOString(), pending.createdAt);
  }
});

test("pendência existente não é sobrescrita por novo registro", async () => {
  const existing = {
    documentId: "created_file",
    title: "Antigo",
    documentType: "documento",
    url: "https://docs.google.com/document/d/created_file/edit",
    workgroupId: "OutroGT",
    destinationFolderId: "outra_pasta",
    createdBy: "123",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "created",
  };
  values.set("drive_pending_moves/created_file", existing);
  const ctx = context();
  await handleFileCreation(ctx, "planilha", "Novo");
  assert.deepEqual(values.get("drive_pending_moves/created_file"), existing);
  assert.ok(!calls.some(call => call[0] === "transaction" && call[1] === "drive_pending_moves/created_file"));
  assert.ok(calls.some(call => call[0] === "share" && call[1] === "created_file"));
  assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));
});

test("sem ctx.from.id não grava pendência e informa o ID do arquivo", async () => {
  const ctx = context();
  ctx.from = undefined;
  await handleFileCreation(ctx, "documento", "Sem usuário");
  assert.equal(values.has("drive_pending_moves/created_file"), false);
  assert.match(ctx.messages.at(-1).text, /ID do usuário não está disponível/);
  assert.ok(ctx.messages.at(-1).text.includes("created_file"));
  assert.ok(calls.some(call => call[0] === "share" && call[1] === "created_file"));
  assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));
});

test("falha ao mover mantém pendência e responde com ID e link sem pedir recriação", async () => {
  moveFailure = new Error("drive indisponível");
  const ctx = context();
  await handleFileCreation(ctx, "documento", "Falha ao mover");
  const message = ctx.messages.at(-1);
  assert.match(message.text, /não foi possível mover o arquivo automaticamente para a raiz do GT/);
  assert.ok(message.text.includes("created_file"));
  assert.ok(message.text.includes("https://docs.google.com/document/d/created_file/edit"));
  assert.doesNotMatch(message.text, /recri/i);
  assert.equal(values.get("drive_pending_moves/created_file").status, "created");
});

test("falha ao compartilhar não impede a movimentação", async () => {
  shareFailure = new Error("permissão indisponível");
  const ctx = context();
  await handleFileCreation(ctx, "planilha", "Compartilhar falhou");
  assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));
  assert.match(ctx.messages.at(-1).text, /Não foi possível compartilhar o arquivo/);
  assert.equal(values.get("drive_pending_moves/created_file").status, "created");
});

test("navegação/back/refresh e conclusão por pastas continuam funcionando", async () => {
  values.set("temp_data/legacy", {data: {
    mode: "create",
    workgroupId: "-1001",
    breadcrumb: [],
    currentFolderId: "root",
    documentId: "created_file",
    documentType: "Documento",
    documentTitle: "Documento - 2026.12.17 - Teste",
  }, expires: Date.now() + 300_000});
  const ctx = context();
  await action("nav_to:legacy:0", ctx);
  const navigated = ctx.messages.at(-1);
  assert.match(navigated.text, /Navegando em/);
  const navCallbacks = navigated.extra.reply_markup.inline_keyboard.flat()
    .map(button => button.callback_data).filter(Boolean);
  assert.ok(navCallbacks.includes("nav_back:legacy"));
  const originalLink = webLink(ctx);
  await action("nav_back:legacy", ctx);
  assert.equal(webLink(ctx), originalLink);
  await action("upd_fld:legacy", ctx);
  assert.equal(webLink(ctx), originalLink);
  assert.ok(calls.some(call => call[0] === "remove" && call[1] === "folders/workgroup_-1001"));
  await action("sel_fld:legacy", ctx);
  assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));
  assert.match(ctx.messages.at(-1).text, /movido com sucesso/);
});

test("link do MiniApp é autocontido e não depende de tempData", async () => {
  const ctx = context();
  await handleFileCreation(ctx, "documento", "Documento");
  const link = webLink(ctx);
  const url = new URL(link);
  assert.equal(url.searchParams.get("documentId"), "created_file");
  assert.equal(url.searchParams.get("group"), "-1001");
  assert.ok(!link.includes("temp"));
  assert.equal([...values.keys()].filter(key => key.startsWith("temp_data/")).length, 0);
});

test("novo chat reconhecido e antigo rejeitado após invalidação", async () => {
  assert.equal((await service.getWorkgroupConfig("-1001")).firebaseKey, "Coordenacao");
  catalog.Coordenacao.chatId = "-2001";
  service.invalidateWorkgroupConfigCache();
  const old = context();
  await handleFileCreation(old, "documento", "Rejeitar");
  assert.equal(calls.filter(call => call[0] === "create").length, 0);
  const current = context(-2001);
  await handleFileCreation(current, "documento", "Novo");
  assert.equal(new URL(webLink(current)).searchParams.get("group"), "-2001");
  assert.ok(![...values.keys()].some(key => key.includes("workgroup_Coordenacao")));
});

test("Drive desativado rejeita criação, nomes de arquivo/upload, pasta e callbacks antigos", async () => {
  values.set("temp_data/legacy", {data: {
    mode: "create",
    workgroupId: "-1001",
    breadcrumb: [],
    currentFolderId: "root",
    documentId: "created_file",
    documentType: "Documento",
    documentTitle: "Documento - 2026.12.17 - Teste",
  }, expires: Date.now() + 300_000});
  const ctx = context();
  catalog.Coordenacao.driveEnabled = false;
  service.invalidateWorkgroupConfigCache();
  calls.length = 0;
  for (const data of ["nav_to:legacy:0", "nav_back:legacy", "upd_fld:legacy", "sel_fld:legacy"]) {
    await action(data, ctx);
  }
  await handleFileCreation(ctx, "planilha", "Não criar");
  ctx.message = {text: "/criar_pasta root Nova", chat: ctx.chat};
  await commands.get("criar_pasta")(ctx);
  ctx.message = {
    text: "/novo_arquivo Arquivo", chat: ctx.chat,
    reply_to_message: {document: {file_id: "telegram_file", file_name: "original.pdf"}},
  };
  await commands.get("novo_arquivo")(ctx);
  assert.equal(calls.filter(call => ["create", "move", "upload", "listFolders", "remove"].includes(call[0])).length, 0);
});

test("modelo criado registra pendência, compartilha, move e exibe MiniApp/arquivo/pasta", async () => {
  values.set("temp_data/template", {data: {
    workgroupId: "-1001", currentFolderId: "root", newTitle: "Teste",
  }, expires: Date.now() + 300_000});
  const ctx = context();
  await action("modelo_model_template", ctx);
  const message = ctx.messages.at(-1);
  assert.match(message.text, /Arquivo criado e salvo na raiz do GT!/);
  const url = new URL(webLink(ctx));
  assert.equal(url.searchParams.get("group"), "-1001");
  assert.equal(url.searchParams.get("documentId"), "created_file");
  assert.equal(url.searchParams.get("documentType"), "documento");
  const buttons = message.extra.reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons.map(button => button.text), [
    "Escolher subpasta no MiniApp",
    "Abrir documento",
    "Abrir pasta do GT",
  ]);
  const urls = buttonUrls(ctx);
  assert.ok(urls.includes("https://docs.google.com/document/d/created_file/edit"));
  assert.ok(urls.includes("https://drive.google.com/drive/folders/root"));
  assert.ok(calls.some(call => call[0] === "share" && call[1] === "created_file"));
  assert.ok(calls.some(call => call[0] === "move" && call[1] === "created_file" && call[2] === "root"));
  const pending = values.get("drive_pending_moves/created_file");
  assert.equal(pending.documentId, "created_file");
  assert.equal(pending.documentType, "documento");
  assert.equal(pending.workgroupId, "Coordenacao");
  assert.equal(pending.destinationFolderId, "root");
  assert.equal(pending.createdBy, "9876");
  assert.equal(pending.status, "created");
  assert.equal(pending.url, "https://docs.google.com/document/d/created_file/edit");
});

test("templates revalidam grupo antes da cópia; callbacks do chat antigo não movem", async () => {
  values.set("temp_data/template", {data: {
    workgroupId: "-1001", currentFolderId: "root", newTitle: "Teste",
  }, expires: Date.now() + 300_000});
  catalog.Coordenacao.chatId = "-2001";
  service.invalidateWorkgroupConfigCache();
  await action("modelo_model_template", context());
  values.set("temp_data/old", {data: {
    mode: "create", workgroupId: "-1001", currentFolderId: "root", documentId: "file",
  }, expires: Date.now() + 300_000});
  await action("sel_fld:old", context());
  values.set("temp_data/legacy", {data: {
    parentFolderId: "root", documentId: "file", documentType: "Documento",
  }, expires: Date.now() + 300_000});
  await action("move_doc:legacy:root", context());
  assert.equal(calls.length, 0);
});

test("atualização de metadados só altera campos do Telegram e preserva gestão", async () => {
  catalog.Coordenacao = {
    chatId: "-1001",
    title: "Antigo",
    description: "Descrição antiga",
    memberCount: 3,
    inviteLink: "",
    iconUrl: "https://exemplo.org/icone.png",
    emoji: "🚲",
    organizationSection: "Executiva",
    strapiWorkgroupId: "wg-1",
    folderId: "root",
    folderUrl: "https://drive.google.com/drive/folders/root",
    labels: {oculto: true, financeiro: false},
    driveEnabled: true,
  };
  service.invalidateWorkgroupConfigCache();
  const result = await updateWorkgroupsInfo({telegram: {
    getChat: async () => ({
      title: "Novo título",
      invite_link: "https://t.me/+convite",
      photo: {big_file_id: "photo"},
    }),
    getChatMembersCount: async () => 42,
    getFile: async () => assert.fail("não gerar URL com token"),
  }});
  assert.equal(result[0].error, undefined);
  assert.equal(result[0].title, "Novo título");
  assert.equal(result[0].memberCount, 42);
  assert.equal(catalog.Coordenacao.chatId, "-1001");
  assert.equal(catalog.Coordenacao.folderId, "root");
  assert.equal(catalog.Coordenacao.folderUrl, "https://drive.google.com/drive/folders/root");
  assert.deepEqual(catalog.Coordenacao.labels, {oculto: true, financeiro: false});
  assert.equal(catalog.Coordenacao.driveEnabled, true);
  assert.equal(catalog.Coordenacao.emoji, "🚲");
  assert.equal(catalog.Coordenacao.organizationSection, "Executiva");
  assert.equal(catalog.Coordenacao.strapiWorkgroupId, "wg-1");
  assert.equal(catalog.Coordenacao.title, "Novo título");
  // campo ausente no retorno do Telegram não vira null
  assert.equal(catalog.Coordenacao.description, "Descrição antiga");
  assert.equal(catalog.Coordenacao.memberCount, 42);
  // inviteLink vazio explícito da gestão nunca é sobrescrito
  assert.equal(catalog.Coordenacao.inviteLink, "");
  // sem estratégia de storage, iconUrl existente permanece intocado
  assert.equal(catalog.Coordenacao.iconUrl, "https://exemplo.org/icone.png");
  assert.equal(
    new Date(catalog.Coordenacao.lastUpdated).toISOString(),
    catalog.Coordenacao.lastUpdated
  );
});

test("inviteLink só é preenchido quando ausente no cadastro", async () => {
  const result = await updateWorkgroupsInfo({telegram: {
    getChat: async () => ({title: "Coordenação", invite_link: "https://t.me/+novo"}),
    getChatMembersCount: async () => 5,
  }});
  assert.equal(result[0].error, undefined);
  assert.equal(catalog.Coordenacao.inviteLink, "https://t.me/+novo");
});

test("falha em um grupo não interrompe a atualização dos demais", async () => {
  catalog = {
    A: {chatId: "-1001", folderId: "root", title: "A"},
    B: {chatId: "-1002", folderId: "root", title: "B"},
  };
  service.invalidateWorkgroupConfigCache();
  const logs = [];
  const originalError = console.error;
  console.error = (...args) => logs.push(args.join(" "));
  let result;
  try {
    result = await updateWorkgroupsInfo({telegram: {
      getChat: async chatId => {
        if (chatId === "-1001") {
          throw new Error("https://api.telegram.org/file/botSEGREDO/foto.jpg");
        }
        return {title: "B novo", description: "Descrição B"};
      },
      getChatMembersCount: async () => 8,
    }});
  } finally {
    console.error = originalError;
  }
  assert.equal(result.length, 2);
  assert.match(result[0].error, /falha na atualização/);
  assert.equal(result[1].error, undefined);
  assert.equal(catalog.B.title, "B novo");
  assert.equal(catalog.B.memberCount, 8);
  assert.ok(logs.every(line => !line.includes("SEGREDO")));
});

test("sincronização de metadados não reverte troca concorrente de chat", async () => {
  const result = await updateWorkgroupsInfo({telegram: {
    getChat: async () => {
      catalog.Coordenacao.chatId = "-2001";
      return {title: "Não aplicar"};
    },
    getChatMembersCount: async () => 10,
  }});
  assert.match(result[0].error, /cadastro alterado/);
  assert.equal(catalog.Coordenacao.chatId, "-2001");
  assert.equal(catalog.Coordenacao.title, "Coordenação");
});

test("usuário comum não ganha permissão de atualização de cadastro", async () => {
  values.set("subscribers/9876", {role: "SUBSCRIBER"});
  const ctx = context();
  await commands.get("atualizar_workgroups")(ctx);
  assert.match(ctx.messages.at(-1).text, /Apenas a coordenação/);
  assert.equal(calls.length, 0);
});

test("comando manual atualiza metadados para coordenação", async () => {
  values.set("subscribers/9876", {role: "AMECICLO_COORDINATORS"});
  const ctx = context();
  await commands.get("atualizar_workgroups")(ctx);
  assert.match(ctx.messages.at(-1).text, /Total: 1 atualizados, 0 com erro/);
  assert.equal(catalog.Coordenacao.memberCount, 3);
  assert.equal(catalog.Coordenacao.description, "Descrição");
});

test("dailyScheduler sincroniza workgroups e registra contagem", async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => {
    if (typeof args[0] === "string") logs.push(args[0]);
  };
  try {
    await runDailyScheduler(bot);
  } finally {
    console.log = originalLog;
  }
  assert.ok(calls.some(call => call[0] === "checkEvents"));
  assert.ok(calls.some(call => call[0] === "checkPedidos"));
  assert.ok(calls.some(call => call[0] === "transaction" && call[1] === "workgroups/Coordenacao"));
  assert.equal(catalog.Coordenacao.memberCount, 3);
  assert.ok(logs.some(line => /Workgroups: 1 atualizados, 0 com erro/.test(line)));
});

test("financeiro usa chave central apesar da troca de título/chat", async () => {
  catalog = {Financeiro: {
    chatId: "-3001", title: "Finanças atuais", labels: {financeiro: true},
  }};
  service.invalidateWorkgroupConfigCache();
  assert.equal(await firebase.getWorkgroupId("Financeiro"), "-3001");
  assert.equal(await service.getWorkgroupConfig("-3001"), undefined);
  catalog.Financeiro.chatId = "-3002";
  service.invalidateWorkgroupConfigCache();
  assert.equal(await firebase.getWorkgroupId("Financeiro"), "-3002");
});

test("scheduler enumera somente GTs Drive válidos sem alterar caminhos/schema", async () => {
  catalog.Off = {chatId: "-1002", folderId: "root", driveEnabled: false};
  catalog.Invalid = {chatId: "1003", folderId: "root"};
  await updateFolderStructures(bot);
  assert.deepEqual(calls.filter(call => call[0] === "remove"), [["remove", "folders/workgroup_-1001"]]);
});

test("Firebase indisponível bloqueia Drive, não consulta Google nem JSON", async () => {
  unavailable = true;
  const ctx = context();
  await action("upd_fld:unknown", ctx);
  await assert.rejects(service.getWorkgroupConfig("-1001"), /WORKGROUPS_UNAVAILABLE/);
  assert.equal(calls.length, 0);
});
