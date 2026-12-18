// src/callbacks/modeloCallbacks.ts
import { Context, Telegraf } from "telegraf";
import {
  copyFile,
  getFileMetadata
} from "../services/google";
import { getTempData } from "../services/firebase";
import { getWorkgroupConfig } from "../services/folderService";
import { finalizeCreatedFile } from "../services/createdFileService";
import { getPreviewTitle } from "../utils/utils";

export function registerModeloUseCallback(bot: Telegraf) {
  bot.action(/modelo_(.+)_(.+)/, async (ctx: Context) => {
    try {
      const match = (ctx as any).match;
      if (!match) {
        await ctx.answerCbQuery("Erro: Dados inválidos.");
        return;
      }
      const [, templateId, tempId] = match;
      
      const data = await getTempData(tempId);
      if (!data) {
        return ctx.answerCbQuery("Dados expirados");
      }

      const { newTitle } = data;
      const workgroupId = data.workgroupId || String(ctx.chat?.id);
      const groupConfig = await getWorkgroupConfig(workgroupId);
      if (!groupConfig || String(ctx.chat?.id) !== groupConfig.value ||
          data.currentFolderId !== groupConfig.folderId) {
        return ctx.editMessageText("❌ Configuração do grupo alterada ou Drive desativado. Inicie novamente.");
      }

      // Obtém os metadados do modelo
      const metadata = await getFileMetadata(templateId);
      const fullTitle = getPreviewTitle(metadata.name || "", newTitle);

      // Copia o arquivo modelo
      const copied = await copyFile(templateId, fullTitle);
      const documentId = copied.documentId || copied.id;
      if (!documentId) {
        throw new Error("Não foi possível obter o ID do documento criado.");
      }

      await finalizeCreatedFile(ctx, {
        documentId,
        documentType: "Documento",
        title: fullTitle,
        linkWorkgroupId: workgroupId,
        groupConfig,
      });
      await ctx.answerCbQuery();
    } catch (error) {
      console.error("Erro ao criar documento a partir do modelo:", error);
      await ctx.reply(
        "Ocorreu um erro ao criar o documento a partir do modelo."
      );
    }
    return;
  });

  // Callback para modelos antigos sem tempId (compatibilidade)
  bot.action(/^modelo_([^_]+)$/, async (ctx: Context) => {
    await ctx.answerCbQuery("Por favor, execute o comando /modelo novamente para usar a nova versão.");
  });
}
