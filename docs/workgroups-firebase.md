# GTs do bot: cadastro central no Firebase

## Fonte de verdade e contrato

O bot lê **somente** `workgroups/{firebaseKey}` via Admin SDK. Não houve leitura,
escrita, deploy ou migração em produção nesta implementação. O contrato abaixo é
validado pelo código; a conformidade dos registros reais deve ser revisada pela
coordenação antes da ativação. Documentos antigos não comprovam o schema real.

```ts
{
  chatId: string;           // inteiro negativo, sem espaços/zeros à esquerda
  title?: string;
  folderId?: string;        // ID, não URL
  folderUrl?: string;       // HTTPS drive.google.com/drive/[u/N/]folders/ID
  labels?: { [name: string]: boolean };
  driveEnabled?: boolean;
  // Demais metadados existentes são preservados.
}
```

- `firebaseKey` é a identidade estável do GT. Nunca renomear a chave para trocar
  o chat. O serviço entrega `{value: chatId, label: title || firebaseKey,
  folderId?, folderUrl?, firebaseKey, labels?, driveEnabled?}`.
- `labels.oculto` significa **ocultar da listagem web**, não bloquear o bot.
  `labels.financeiro` também é preservado; não é uma permissão administrativa.
- Durante a transição, chat válido + pasta válida + `driveEnabled !== false`
  habilitam o Drive. `false` bloqueia explicitamente criação, navegação,
  movimentação e sincronização Drive do GT. Não existe fallback para contornar
  esse bloqueio. Uma política opt-in exigiria outra alteração, após revisão.
- Um GT válido sem pasta pode continuar sendo destino de notificações e usar
  funções não Drive. `driveEnabled` não é um interruptor geral do Telegram.
  Os fluxos financeiros identificam o GT por chave/título central, sem exigir
  pasta de GT para enviar notificações (pastas dos projetos são outro cadastro).
- Registro removido ou com chat inválido não autoriza comandos de GT.
  IDs duplicados bloqueiam **todos** os registros envolvidos, inclusive quando
  um deles está desativado/inválido. Nome/título ambíguo não escolhe o primeiro.
- Valores antigos como `workgroups/GT: "-100..."` precisam de conversão revisada
  para objeto. Não são aceitos implicitamente. Não inferimos pasta de uma URL.
- Campos conhecidos inválidos bloqueiam aquele registro; ausência do nó resulta
  em lista vazia. Falha de leitura/schema raiz inválido gera erro seguro.
  Diagnósticos incluem códigos e chaves dos registros, não payloads do SDK,
  tokens ou credenciais.

## Cache e indisponibilidade

`services/workgroupService.ts` é a fronteira Firebase; `workgroupRegistry.ts`
valida, lista e resolve chats/nomes. TTL em memória: **60 segundos por instância**,
com compartilhamento de leituras simultâneas. `invalidateWorkgroupConfigCache()`
invalida explicitamente a instância atual, inclusive leituras em andamento.
Não há comando novo de edição de cadastro/invalidação para usuários Telegram.
Para propagar uma alteração a todas as instâncias, aguarde o TTL.

Não há fallback JSON, nem stale-cache após o TTL. Durante indisponibilidade,
somente a configuração ainda dentro dos 60 segundos pode ser usada. Após isso,
operações que dependem da configuração falham sem chamar Google Drive; a próxima
leitura tenta novamente. Não é necessário configurar/remover fallback.

O cache de pastas permanece exatamente em
`folders/workgroup_${chatId}/levels/${folderId}`. Não se usa `firebaseKey` nesse
namespace. `getOrCacheFolderLevel`, `clearFolderCache` e `forceUpdateFolderTree`
revalidam a habilitação, mas mantêm seus algoritmos existentes. O scheduler
continua usando `forceUpdateFolderTree`, agora enumerando GTs Drive do serviço.
Não há crawling novo, migração de cache ou limpeza automática do chat antigo.

## Preparação e dry-run (sem escrita)

1. Faça backup seguro do nó `workgroups` e revise os campos reais. Não versione
   exports do Firebase ou credenciais.
2. Use um export **somente do conteúdo de `/workgroups`**, em máquina autorizada:

   ```sh
   cd functions
   npm run workgroups:plan -- --firebase-export /caminho/seguro/workgroups.json
   ```

   O script é offline, não inicializa Firebase/Google, não acessa produção e
   **não tem modo de aplicação**. JSON é usado apenas como referência histórica.
   Saída: `dryRun`, `proposals` (campos ausentes e nomes de campos conflitantes),
   `review` (sem correspondência única, formato antigo, duplicatas/inválidos).
   Não imprime outros metadados do export. Não passe um backup do banco inteiro.

3. A correspondência considera chave, título ou chat exatos. Ambiguidade ou GT
   inexistente exige revisão manual; não cria registros nem renomeia chaves.
   Só propõe `chatId/title/folderId/folderUrl` ausentes; valores existentes,
   `labels`, `driveEnabled` e metadados nunca são substituídos. Divergências,
   inclusive um chat novo já cadastrado, ficam como conflitos sem overwrite.
4. Confirme cada proposta com a coordenação. A aplicação é uma ação administrativa
   separada, com nova leitura/backup e escrita apenas dos campos aprovados; nunca
   importe a proposta sobre o nó inteiro. Revalide duplicatas no momento da escrita.
5. Antes de ativar esta versão do bot, complete os registros necessários e teste
   em emulador/homologação. Um JSON antigo, sozinho, não habilita nenhum grupo.

## Trocar o chat da Coordenação

1. Identifique o novo chat (ID negativo) e confirme a presença/permissões do bot.
   Confirme a pasta institucional; normalmente ela permanece a mesma.
2. Faça backup do registro atual. Verifique que o novo `chatId` não está em outro
   GT, inclusive oculto/desativado. Registre responsável, motivo e valores
   anterior/novo na auditoria administrativa.
3. Atualize **apenas `chatId` no mesmo `workgroups/{firebaseKey}`**; confirme
   `folderId` e `driveEnabled`. Preserve labels, pasta e todos os outros metadados.
   Não copie o registro para outra chave e não edite o JSON.
4. Invalide o cache na instância controlada ou aguarde 60 segundos desde a escrita
   para todas as instâncias. Requisições já em execução não são canceladas
   retroativamente.
5. Teste `/novo_arquivo` e `/criar_pasta` no chat novo e a rejeição no antigo;
   teste também seleção por template e botões antigos de navegação/movimentação.
   Não teste criação em produção sem autorização.
6. O namespace antigo de pastas pode ser abandonado. O novo usa
   `folders/workgroup_<novoChatId>/levels/...` e carrega pela lógica existente.
   Não é necessário excluir/migrar caches em massa.

Para desligar apenas o Drive de um chat, defina `driveEnabled: false` e aguarde
o mesmo TTL; isso não o oculta automaticamente no site.

### Rollback

Faça backup do estado atual e, após confirmação administrativa, restaure apenas
os campos alterados do registro preservando `firebaseKey` e metadados concorrentes.
Revalide duplicatas e aguarde TTL/invalide. Confirme inversamente os chats aceito
e rejeitado. Não restaure o banco inteiro nem exclua caches. Retornar ao binário
antigo baseado no JSON pode **ressuscitar chats removidos/desativados** e não é
um rollback seguro sem revisão específica dessa configuração estática.

## Contrato para a futura gestão web

A Ameciclistas já tem `/grupos-de-trabalho/gestao`; **esta entrega não implementa
nem afirma que a página já edita chat/ativação**. Essa evolução deve:

- editar `chatId` e `driveEnabled` no registro estável, preservando metadados;
- validar formato, pasta, URLs, labels e duplicatas globais, inclusive GTs ocultos
  ou desativados, com checagem atômica para evitar concorrência;
- autorizar **na action/backend** somente coordenação; nunca confiar em campos
  do frontend, IDs/query params, visibilidade do botão ou admin do chat Telegram;
- respeitar o modelo de roles em `subscribers` (o bot identifica coordenação por
  `role === "AMECICLO_COORDINATORS"`); revisar a equivalência com a sessão web;
- exigir confirmação explícita da troca (GT, chat antigo/novo, pasta e impacto),
  gerar auditoria com autor/data/diff e invalidar/aguardar o cache;
- nunca enviar service-account keys, tokens ou permissões de escrita
  administrativa ao cliente.

O comando preexistente `/atualizar_workgroups` só atualiza metadados Telegram,
restrito à role de coordenação, e o `dailyScheduler` executa a mesma
sincronização automaticamente. Cada execução registra apenas a contagem de GTs
atualizados e com erro, sem logar URLs do Telegram.

Regras da sincronização:

- por GT, atualiza somente `title`, `description`, `memberCount`, `lastUpdated`
  e `iconUrl`; se o Telegram não retornar um campo, o valor anterior é mantido
  (nunca se grava `null` por ausência);
- preserva sempre `emoji`, `organizationSection`, `strapiWorkgroupId`,
  `folderId`, `folderUrl`, `labels`, `driveEnabled`, `chatId` e demais campos;
- `inviteLink` nunca é sobrescrito quando já existe no cadastro, mesmo que seja
  string vazia; só é preenchido se ausente e disponível no Telegram. O bot não
  gera nem revoga convites;
- a transação tolera cache local vazio, não recria GT removido e rejeita a
  escrita se o `chatId` tiver mudado durante a leitura;
- falha em um GT não interrompe os demais, e erros crus do SDK/Telegram não são
  impressos nos logs.

**Limitação de `iconUrl`:** este repositório não possui bucket Firebase Storage
nem endpoint institucional configurado para publicar a foto do chat em uma URL
pública estável. Por isso `iconUrl` **não é atualizado** nesta versão, mesmo
quando `ChatFullInfo.photo` existe. Não persistimos `file_path` nem URLs
`api.telegram.org/file/bot<token>/...`, que vazariam o token do bot. Possíveis
URLs desse tipo já existentes devem ser auditadas separadamente, sem limpeza
automática. Para habilitar a sincronização de ícone no futuro, será necessário
definir um destino público estável (ex.: bucket com leitura pública) e baixar a
foto server-side via `getFile` antes de gravar apenas a URL publicada.
`/limpar_cache_pastas` também exige coordenação.

## Arquivos e validação

- Novos: `functions/src/services/workgroup{Registry,Service,Migration}.ts`,
  `functions/scripts/plan-workgroup-migration.js` e
  `functions/tests/workgroups-{registry,integration,audit,cli}.test.js`
  (com fixture sintética em `functions/tests/fixtures/workgroups.json`).
- Consumidores: `services/{firebase,folderService}.ts`, `index.ts`,
  `commands/{novo_arquivo,criar_pasta,evento,complementar_evento,atribuirEvento,
  ajudante_financeiro,processar_extrato,demanda,resumo,transcrever,
  limpar_cache_pastas,atualizar_workgroups}.ts`,
  `callbacks/{novoArquivoCallback,modeloChooserCallback,folderNavigationCallback,
  folderChooserCallback,ajudanteFinanceiroCallback,receiptTypeCallback}.ts`,
  `handlers/salePaymentHandler.ts`,
  `scheduler/{updateFolderStructures,checkEvents,checkScheduledPayments,
  updatePinnedDemands,updateWorkgroupsInfo}.ts`.
- Imports estáticos em `archived_commands` também foram substituídos; inclusive
  `ajudante_financeiro/atualizar_pendencias.ts`, ainda usado pelo runtime.
  Arquivados não reativados continuam fora do build conforme `tsconfig.json`.
- `utils/ameciclistas.ts`: preserva link HTTPS normal de grupo e normaliza tipo
  sem acentos; `AMECICLISTAS_WEB_URL` continua configurável. Não usa `web_app`.

```sh
cd functions
npm run build
npm run lint
npm run test:workgroups
```

Os testes usam Firebase/Google em memória, sem rede ou credenciais: configuração
legada válida, ausência, duplicatas, desativação, TTL, invalidação concorrente,
indisponibilidade sem fallback, dry-run, quatro tipos de criação, links,
navegação/volta/refresh/conclusão, templates, financeiro, enumeração do scheduler,
namespace por chatId e auditoria de imports/`await`. O lint usa a configuração
ESLint existente (não é uma auditoria completa dos TypeScripts legados); o build
verifica os tipos dos módulos em uso.

Limitações: sem teste end-to-end Telegram/Drive/Firebase real; sem mudança em
Google JWT, `GOOGLE_SUBJECT`, credenciais ou propriedade institucional; sem deploy;
`iconUrl` não é sincronizado por ausência de armazenamento público estável; a
resolução web das pendências gravadas em `drive_pending_moves` não faz parte
deste repositório. O link existente é contexto para o login web, não
autenticação. Dados históricos que guardam o chat antigo (por exemplo eventos)
não são reescritos automaticamente nesta migração.
