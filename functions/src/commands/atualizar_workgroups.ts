import { Context, Telegraf } from "telegraf";
import { updateWorkgroupsInfo } from "../scheduler/updateWorkgroupsInfo";
import { getUserData } from "../services/firebase";

function registerAtualizarWorkgroupsCommand(bot: Telegraf): void {
  bot.command("atualizar_workgroups", async (ctx: Context): Promise<void> => {
    console.log("[atualizar_workgroups] Comando executado");

    try {
      if (!ctx.from || (await getUserData(ctx.from.id))?.role !== "AMECICLO_COORDINATORS") {
        await ctx.reply("❌ Apenas a coordenação pode atualizar metadados dos grupos.");
        return;
      }
      await ctx.reply("🔄 Atualizando informacoes dos grupos de trabalho...");
      const results = await updateWorkgroupsInfo(bot);

      const updated = results.filter((r) => !r.error);
      const errors = results.filter((r) => r.error);
      console.log(
        `[atualizar_workgroups] ${updated.length} atualizados, ${errors.length} com erro`
      );

      let message = "✅ Informacoes dos grupos de trabalho atualizadas!\n\n";

      if (updated.length > 0) {
        message += "📊 Grupos atualizados:\n";
        for (const r of updated) {
          const title = r.title || r.name;
          const members = r.memberCount !== null ? `${r.memberCount} membros` : "sem dados";
          message += `• ${title} (${members})\n`;
        }
      }

      if (errors.length > 0) {
        message += `\n❌ Erros (${errors.length}):\n`;
        for (const r of errors) {
          message += `• ${r.name}: ${r.error}\n`;
        }
      }

      message += `\n📊 Total: ${updated.length} atualizados, ${errors.length} com erro.`;
      await ctx.reply(message);
    } catch {
      // Não logar o erro cru: pode conter URLs com token do bot.
      console.error("[atualizar_workgroups] Erro ao atualizar workgroups");
      await ctx.reply("❌ Erro ao atualizar informacoes dos grupos de trabalho. Verifique os logs.");
    }
  });
}

export const atualizarWorkgroupsCommand = {
  register: registerAtualizarWorkgroupsCommand,
  name: () => "/atualizar_workgroups",
  description: () => "Atualiza informacoes dos grupos de trabalho",
  help: () => "Comando administrativo para atualizar informacoes (titulo, membros, icone) de todos os grupos de trabalho."
};
