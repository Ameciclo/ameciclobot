/*
 * Ameciclo Bot - Daily Scheduler Index
 * Executa diariamente às 16:20: checkEvents, checkPedidosInformacao e
 * sincronização dos metadados dos GTs.
 */

import { Telegraf } from "telegraf";
import { checkEvents } from "./checkEvents";
import { checkPedidosInformacao } from "./checkPedidosInformacao";
import { updateWorkgroupsInfo } from "./updateWorkgroupsInfo";

export async function runDailyScheduler(bot: Telegraf): Promise<void> {
  const now = new Date();
  console.log(`RUN: Daily Scheduler executado em ${now.toISOString()}`);
  let firstError: unknown = null;

  try {
    // Executa checkEvents
    console.log("Executando checkEvents...");
    await checkEvents(bot);
  } catch {
    console.error("[Daily Scheduler] Erro em checkEvents");
    firstError = firstError || new Error("CHECK_EVENTS_FAILED");
  }

  try {
    // Executa checkPedidosInformacao
    console.log("Executando checkPedidosInformacao...");
    await checkPedidosInformacao(bot);
  } catch {
    console.error("[Daily Scheduler] Erro em checkPedidosInformacao");
    firstError = firstError || new Error("CHECK_PEDIDOS_FAILED");
  }

  try {
    // Sincroniza metadados Telegram dos grupos de trabalho
    console.log("Atualizando metadados dos workgroups...");
    const results = await updateWorkgroupsInfo(bot);
    const updated = results.filter(result => !result.error).length;
    const errors = results.filter(result => result.error).length;
    console.log(
      `[Scheduler] Workgroups: ${updated} atualizados, ${errors} com erro`
    );
  } catch {
    console.error("[Daily Scheduler] Falha ao atualizar metadados dos workgroups");
    firstError = firstError || new Error("WORKGROUPS_UPDATE_FAILED");
  }

  if (firstError) {
    console.error("Daily Scheduler concluído com erros");
    throw firstError;
  }

  console.log("Daily Scheduler concluído com sucesso");
}
