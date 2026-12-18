import { Telegraf } from "telegraf";
import { admin } from "../config/firebaseInit";
import { listWorkgroups, invalidateWorkgroupConfigCache } from "../services/workgroupService";

export interface WorkgroupUpdateResult {
  name: string;
  title: string | null;
  memberCount: number | null;
  error?: string;
}

type TelegramChatFields = {
  title?: unknown;
  description?: unknown;
  invite_link?: unknown;
  photo?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function updateWorkgroupsInfo(
  bot: Telegraf
): Promise<WorkgroupUpdateResult[]> {
  console.log("[Scheduler] Atualizando informacoes dos workgroups...");

  const groups = await listWorkgroups();

  const results: WorkgroupUpdateResult[] = [];

  for (const group of groups) {
    const name = group.firebaseKey;
    try {
      const chatId = group.value;

      const chat = await bot.telegram.getChat(chatId) as unknown as TelegramChatFields;
      const telegramTitle = typeof chat.title === "string" && chat.title.length > 0
        ? chat.title
        : undefined;
      const telegramDescription = typeof chat.description === "string"
        ? chat.description
        : undefined;
      const telegramInviteLink = typeof chat.invite_link === "string" &&
        chat.invite_link.length > 0
        ? chat.invite_link
        : undefined;

      const fetchedMemberCount = await bot.telegram.getChatMembersCount(chatId);
      const telegramMemberCount = typeof fetchedMemberCount === "number" &&
        Number.isFinite(fetchedMemberCount)
        ? fetchedMemberCount
        : undefined;

      // iconUrl não é atualizado: não há estratégia de armazenamento público estável
      // (bucket Firebase Storage ou URL institucional) configurada neste projeto.
      // Persistir file_path ou URL api.telegram.org/file/bot<token>/... vazaria o token.
      const result = await admin.database().ref(`/workgroups/${name}`).transaction(
        current => {
          if (current === null || current === undefined) {
            // Cache local vazio no início da transação: devolver null permite ao SDK
            // consultar o servidor e reexecutar o callback com o valor real.
            // Se o cadastro não existir, a transação termina sem recriar o nó.
            return null;
          }
          const record = asRecord(current);
          if (!record || record.chatId !== chatId) {
            return undefined;
          }

          const updates: Record<string, unknown> = {
            lastUpdated: new Date().toISOString(),
          };
          if (telegramTitle !== undefined) updates.title = telegramTitle;
          if (telegramDescription !== undefined) updates.description = telegramDescription;
          if (telegramMemberCount !== undefined) updates.memberCount = telegramMemberCount;
          // A gestão é dona do inviteLink, inclusive quando vazio explícito.
          if (telegramInviteLink !== undefined &&
              !Object.prototype.hasOwnProperty.call(record, "inviteLink")) {
            updates.inviteLink = telegramInviteLink;
          }

          // Preserva emoji, organizationSection, strapiWorkgroupId, folderId,
          // folderUrl, labels, driveEnabled, chatId e demais metadados existentes.
          return { ...record, ...updates };
        },
        undefined,
        false
      );

      if (!result.committed) {
        results.push({ name, title: null, memberCount: null, error: "cadastro alterado durante atualização" });
        continue;
      }
      const committedRecord = result.snapshot ? asRecord(result.snapshot.val()) : null;
      if (result.snapshot && !committedRecord) {
        results.push({ name, title: null, memberCount: null, error: "cadastro alterado durante atualização" });
        continue;
      }

      const title = typeof committedRecord?.title === "string"
        ? committedRecord.title
        : telegramTitle ?? null;
      const memberCount = typeof committedRecord?.memberCount === "number"
        ? committedRecord.memberCount
        : telegramMemberCount ?? null;

      console.log(`[Scheduler] Atualizado: ${name} (${memberCount ?? "?"} membros)`);
      results.push({ name, title, memberCount });
    } catch {
      // Não logar o erro cru: respostas do SDK/Telegram podem conter URLs com token.
      console.error(`[Scheduler] Falha ao atualizar metadados de ${name}`);
      results.push({ name, title: null, memberCount: null, error: "falha na atualização" });
    }
  }

  invalidateWorkgroupConfigCache();
  console.log("[Scheduler] Atualizacao de workgroups concluida");
  return results;
}
