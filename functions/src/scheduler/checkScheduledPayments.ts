import { Telegraf } from "telegraf";
import { PaymentRequest } from "../config/types";
import { getAllRequests } from "../services/firebase";

import { getWorkgroupByName } from "../services/workgroupService";
import projectsSpreadsheet from "../credentials/projectsSpreadsheet.json";

export const checkScheduledPayments = async (bot: Telegraf, privateChatId?: number) => {
  console.log("Iniciando verificação de agendamentos bancários...");
  try {
    // Obtém todas as solicitações (requests) do Firebase
    const requestsData = await getAllRequests();

    const scheduledPayments: PaymentRequest[] = [];
    const today = new Date();
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);
    const oneWeekLater = new Date();
    oneWeekLater.setDate(today.getDate() + 8);

    // Filtra os requests conforme critérios
    Object.values(requestsData).forEach((req: any) => {
      if (
        req.transactionType === "Agendar pagamento" &&
        req.status === "confirmed"
      ) {
        const paymentDate = new Date(req.paymentDate);
        if (paymentDate >= tomorrow && paymentDate <= oneWeekLater) {
          scheduledPayments.push(req as PaymentRequest);
        }
      }
    });

    if (scheduledPayments.length > 0) {
      let message = "📢 *Agendamentos Bancários para os próximos dias:*\n\n";
      scheduledPayments.forEach((payment, index) => {
        message += `*${index + 1}.* 📄 Projeto: ${payment.project.name}\n`;
        message += `    👤 Fornecedor: ${payment.supplier.nickname}\n`;
        message += `    📅 Data: ${payment.paymentDate}\n`;
        message += `    💲 Valor: ${payment.value || "N/A"}\n\n`;
      });
      const targetChatId = privateChatId ||
        (await getWorkgroupByName(projectsSpreadsheet.workgroup))?.value;
      if (!targetChatId) throw new Error("FINANCE_WORKGROUP_NOT_CONFIGURED");
      
      await bot.telegram.sendMessage(targetChatId, message, {
        parse_mode: "Markdown",
      });
      console.log(`Notificação de agendamentos enviada para ${privateChatId ? 'chat privado' : 'grupo financeiro'}.`);
    } else {
      console.log("Nenhum agendamento encontrado para os próximos 3 dias.");
    }
  } catch (error) {
    console.error("Erro ao verificar agendamentos bancários:", error);
  }
};
