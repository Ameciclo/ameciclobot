import { Context } from "telegraf";
import { createPostCreationKeyboard } from "../callbacks/folderNavigationCallback";
import {
  buildGoogleDriveSelectUrl,
  getDocumentUrl,
  normalizeDocumentType,
} from "../utils/ameciclistas";
import { registerDrivePendingMove } from "./firebase";
import { moveDocumentToFolder, shareDocumentWithDomain } from "./google";
import { DriveWorkgroupConfig } from "./workgroupRegistry";

export interface FinalizeCreatedFileParams {
  documentId: string;
  documentType: string;
  title: string;
  /** Chat do GT usado no deep link do MiniApp. */
  linkWorkgroupId: string;
  groupConfig: DriveWorkgroupConfig;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "erro desconhecido";
}

/**
 * Finaliza um arquivo já criado/copiado: registra a pendência de movimentação,
 * compartilha com o domínio, move para a raiz do GT e responde com os links.
 *
 * Nenhuma falha posterior à criação pode esconder o documentId do usuário.
 */
export async function finalizeCreatedFile(
  ctx: Context,
  params: FinalizeCreatedFileParams
): Promise<void> {
  const { documentId, documentType, title, linkWorkgroupId, groupConfig } = params;
  const normalizedType = normalizeDocumentType(documentType);
  const documentUrl = getDocumentUrl(normalizedType, documentId);

  const webSelectUrl = buildGoogleDriveSelectUrl({
    workgroupId: linkWorkgroupId,
    documentId,
    documentType: normalizedType,
    documentTitle: title,
  });
  const keyboard = createPostCreationKeyboard({
    webSelectUrl,
    documentId,
    documentType: normalizedType,
    folderId: groupConfig.folderId,
    folderUrl: groupConfig.folderUrl,
  });

  const userId = ctx.from?.id;
  const createdBy = userId === undefined || userId === null ? null : String(userId);

  let pendingRegistered = false;
  let pendingAlreadyExisted = false;
  let pendingError: string | null = null;

  if (createdBy) {
    try {
      pendingRegistered = await registerDrivePendingMove({
        documentId,
        title,
        documentType: normalizedType,
        url: documentUrl,
        workgroupId: groupConfig.firebaseKey,
        destinationFolderId: groupConfig.folderId,
        createdBy,
        createdAt: new Date().toISOString(),
        status: "created",
      });
      pendingAlreadyExisted = !pendingRegistered;
    } catch (error) {
      pendingError = errorMessage(error);
      console.error(
        `[createdFile] Falha ao registrar pendência para ${documentId}: ${pendingError}`
      );
    }
  }

  let moved = false;
  try {
    await moveDocumentToFolder(documentId, groupConfig.folderId);
    moved = true;
  } catch (error) {
    console.error(
      `[createdFile] Falha ao mover ${documentId} para a raiz do GT: ${errorMessage(error)}`
    );
  }

  let shareFailed = false;
  try {
    await shareDocumentWithDomain(documentId);
  } catch (error) {
    shareFailed = true;
    console.error(
      `[createdFile] Falha ao compartilhar ${documentId} com @ameciclo.org: ${errorMessage(error)}`
    );
  }

  const pendingAvailable = pendingRegistered || pendingAlreadyExisted;
  const lines: string[] = [];

  if (moved) {
    lines.push("✅ Arquivo criado e salvo na raiz do GT!");
  } else {
    lines.push(
      "✅ Arquivo criado, mas não foi possível mover o arquivo automaticamente para a raiz do GT."
    );
  }

  lines.push("", `📝 ${documentType}: ${title}`);

  if (moved) {
    lines.push(
      "",
      "Use o MiniApp para escolher uma subpasta ou manter na raiz do GT. " +
      "Os links abaixo abrem o arquivo e a pasta do GT."
    );
  } else {
    lines.push(
      "",
      `🆔 ID do arquivo: ${documentId}`,
      `🔗 Link do arquivo: ${documentUrl}`,
      "",
      pendingAvailable
        ? "A pendência foi mantida para a Ameciclistas concluir a movimentação."
        : "A pendência de movimentação não pôde ser registrada; guarde o ID do arquivo.",
      "Os links abaixo abrem o arquivo e a pasta do GT."
    );
  }

  if (moved && !createdBy) {
    lines.push(
      "",
      `⚠️ O ID do usuário não está disponível, então a pendência não foi registrada. Guarde o ID do arquivo: ${documentId}`
    );
  } else if (moved && pendingError) {
    lines.push(
      "",
      `⚠️ Não foi possível registrar a pendência de movimentação. Guarde o ID do arquivo: ${documentId}`
    );
  }

  if (shareFailed) {
    lines.push(
      "",
      "⚠️ Não foi possível compartilhar o arquivo com o domínio @ameciclo.org."
    );
  }

  const text = lines.join("\n");
  const extra = { reply_markup: { inline_keyboard: keyboard } };
  try {
    await ctx.editMessageText(text, extra);
  } catch (editError) {
    console.error(
      `[createdFile] Falha ao editar resultado de ${documentId}: ${errorMessage(editError)}`
    );
    try {
      await ctx.reply(text, extra);
    } catch (replyError) {
      console.error(
        `[createdFile] Falha ao responder resultado de ${documentId}: ${errorMessage(replyError)}`
      );
    }
  }
}
