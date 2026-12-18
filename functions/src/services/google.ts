// google.ts service
// Serviços para interação com as APIs do Google: Drive, Sheets, Calendar, Docs, Slides e Forms.

import { google } from "googleapis";
import * as admin from "firebase-admin";
import google_keys from "../credentials/google.json";
import firebaseCredentials from "../credentials/firebaseServiceKey.json";
import { toDays } from "../utils/utils";
import { updatePaymentRequest } from "./firebase";
import { CalendarConfig, PaymentRequest } from "../config/types";
import calendars from "../credentials/calendars.json";
import projectsSpreadsheet from "../credentials/projectsSpreadsheet.json";
import emailalias from "../credentials/emailalias.json";

const api_key = google_keys.api_key;
const credentials = firebaseCredentials;
const ACT_AS = emailalias.GOOGLE_SUBJECT;

export function getJwt(subject = ACT_AS) {
  return new google.auth.JWT({
    email: credentials.client_email,
    // cuidado com \n quando vier de env
    key: (credentials.private_key || "").replace(/\\n/g, "\n"),
    scopes: [
      "https://www.googleapis.com/auth/drive",
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/documents",
      "https://www.googleapis.com/auth/presentations",
      "https://www.googleapis.com/auth/calendar",
    ],
    subject, // <- magia: impersona o bot@
  });
}

// Reutilizamos o mesmo JWT para todas as chamadas (impersonado)
const auth = getJwt();

export function getSheetsClient() {
  return google.sheets({ version: "v4", auth });
}

// ------------------------------------------------------
// Google Drive Functions
// ------------------------------------------------------

import { Readable } from "stream";

function bufferToStream(buffer: Buffer | ArrayBuffer): Readable {
  if (buffer instanceof ArrayBuffer) {
    // Converte ArrayBuffer para Buffer
    const uint8Array = new Uint8Array(buffer);
    return Readable.from(Buffer.from(uint8Array));
  }
  return Readable.from(buffer);
}

export async function uploadFile(
  fileBuffer: Buffer | ArrayBuffer,
  fileName: string,
  folderId: string,
  mimeType: string
): Promise<string | null | undefined> {
  const drive = google.drive({ version: "v3", auth });

  try {
    const uploadResponse = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folderId],
      },
      media: {
        mimeType,
        body: bufferToStream(fileBuffer),
      },
      fields: "id,webViewLink",
    });

    return uploadResponse.data.webViewLink;
  } catch (error) {
    console.error("Erro ao fazer upload do arquivo:", error);
    throw error;
  }
}

export async function uploadInvoice(
  fileBuffer: Buffer | ArrayBuffer,
  fileName: string,
  folderId: string
): Promise<string | null | undefined> {
  return uploadFile(fileBuffer, fileName, folderId, "application/pdf");
}

export async function uploadCSVToDrive(
  fileContent: string,
  fileName: string,
  folderId: string
): Promise<string> {
  try {
    const drive = google.drive({ version: "v3", auth });

    const response = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folderId],
        mimeType: "text/csv",
      },
      media: {
        mimeType: "text/csv",
        body: fileContent,
      },
      fields: "id, webViewLink",
    });
    console.log("[uploadCSVToDrive] Arquivo enviado.");
    // Retorna o link para visualização (webViewLink)
    return response.data.webViewLink || "";
  } catch (error) {
    console.error("Erro ao enviar CSV para o Drive:", error);
    throw error;
  }
}

export async function listModelsFromFolder(
  folderId: string
): Promise<{ id: string; name: string }[]> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false and (mimeType='application/vnd.google-apps.document' or mimeType='application/vnd.google-apps.spreadsheet' or mimeType='application/vnd.google-apps.presentation' or mimeType='application/vnd.google-apps.form')`,
      fields: "files(id, name)",
    });
    const files = res.data.files || [];
    return files.map((file) => ({
      id: file.id!,
      name: file.name || "",
    }));
  } catch (error) {
    console.error("Erro ao listar modelos:", error);
    throw error;
  }
}

export async function createFolder(
  folderName: string,
  parentFolderId: string
): Promise<{ id: string; name: string } | null> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const response = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentFolderId],
      },
      fields: "id, name",
    });
    
    console.log(`Pasta "${folderName}" criada com sucesso`);
    return {
      id: response.data.id!,
      name: response.data.name!,
    };
  } catch (error) {
    console.error("Erro ao criar pasta:", error);
    return null;
  }
}

export async function listFolders(
  parentFolderId: string
): Promise<{ id: string; name: string }[]> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const res = await drive.files.list({
      q: `'${parentFolderId}' in parents and trashed = false and mimeType='application/vnd.google-apps.folder'`,
      fields: "files(id, name)",
      orderBy: "name",
    });
    const folders = res.data.files || [];
    return folders.map((folder) => ({
      id: folder.id!,
      name: folder.name || "",
    }));
  } catch (error) {
    console.error("Erro ao listar pastas:", error);
    throw error;
  }
}

export async function checkFolderExists(
  parentFolderId: string,
  folderName: string
): Promise<{ exists: boolean; folderId?: string }> {
  try {
    const folders = await listFolders(parentFolderId);
    const existingFolder = folders.find(folder => 
      folder.name.toLowerCase() === folderName.toLowerCase()
    );
    
    if (existingFolder) {
      return { exists: true, folderId: existingFolder.id };
    }
    
    return { exists: false };
  } catch (error) {
    console.error("Erro ao verificar se pasta existe:", error);
    return { exists: false };
  }
}

export async function getFileMetadata(
  fileId: string
): Promise<{ name: string }> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const res = await drive.files.get({
      fileId,
      fields: "name",
    });
    return { name: res.data.name || "" };
  } catch (error) {
    console.error("Erro ao obter metadados do arquivo:", error);
    throw error;
  }
}

export async function copyFile(
  templateId: string,
  newTitle: string
): Promise<any> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const res = await drive.files.copy({
      fileId: templateId,
      requestBody: { name: newTitle },
      fields: "id",
    });
    return res.data;
  } catch (error) {
    console.error("Erro ao copiar arquivo:", error);
    throw error;
  }
}

export async function moveDocumentToFolder(
  documentId: string,
  folderId: string
): Promise<any> {
  const drive = google.drive({ version: "v3", auth });
  try {
    // Obter os pais atuais do arquivo (normalmente a raiz do "Meu Drive")
    const file = await drive.files.get({
      fileId: documentId,
      fields: "parents",
      supportsAllDrives: true,
    });
    const previousParents = (file.data.parents || []).filter(parent => parent !== folderId);
    // Atualiza os pais: adiciona a pasta do GT e remove todos os pais anteriores
    const response = await drive.files.update({
      fileId: documentId,
      addParents: folderId,
      ...(previousParents.length > 0
        ? { removeParents: previousParents.join(",") }
        : {}),
      fields: "id, parents",
      supportsAllDrives: true,
    });
    console.log("Documento movido para a pasta:", folderId);
    return response.data;
  } catch (error) {
    console.error("Erro ao mover documento:", error);
    throw error;
  }
}

function isDuplicatePermissionError(error: any): boolean {
  const status = error?.code ?? error?.status ?? error?.response?.status;
  if (status === 409) {
    return true;
  }

  const errors = [
    ...(Array.isArray(error?.errors) ? error.errors : []),
    ...(Array.isArray(error?.response?.data?.error?.errors)
      ? error.response.data.error.errors
      : []),
  ];
  if (errors.some((entry: any) => {
    const reason = String(entry?.reason || "").toLowerCase();
    return reason === "duplicate" || reason.includes("already");
  })) {
    return true;
  }

  const message = String(
    error?.message || error?.response?.data?.error?.message || ""
  ).toLowerCase();
  return /already exists|already shared|permission.*already|duplicate/.test(message);
}

export async function shareDocumentWithDomain(
  documentId: string,
  domain: string = "ameciclo.org"
): Promise<void> {
  const drive = google.drive({ version: "v3", auth });
  try {
    await drive.permissions.create({
      fileId: documentId,
      requestBody: {
        type: "domain",
        role: "writer",
        domain,
        allowFileDiscovery: false,
      },
      supportsAllDrives: true,
      sendNotificationEmail: false,
    });
  } catch (error: any) {
    if (isDuplicatePermissionError(error)) {
      return;
    }
    console.error("Erro ao compartilhar documento com o domínio:", error?.message || error);
    throw error;
  }
}

// Cria uma nova planilha
export async function createSheet(title: string): Promise<any> {
  const sheets = google.sheets({ version: "v4", auth });
  try {
    const response = await sheets.spreadsheets.create({
      requestBody: { properties: { title } },
    });
    console.log("Planilha criada.");
    return response.data;
  } catch (error) {
    console.error("Erro ao criar planilha:", error);
    throw error;
  }
}

// ------------------------------------------------------
// Google Sheets Functions
// ------------------------------------------------------

// Faz o append de uma linha na planilha informada (projectsSpreadsheet.id)
// A aba é indicada pelo campo "sheet" do account (matchedAccount)
export async function appendExtratoRow(
  spreadsheetId: string,
  sheetName: string,
  rowValues: any[]
): Promise<void> {
  try {
    const range = `${sheetName}!A:D`;
    const sheets = getSheetsClient();
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [rowValues] },
    });
    console.log("[appendExtratoRow] Linha adicionada.");
  } catch (error) {
    console.error("Erro ao fazer append na planilha:", error);
    throw error;
  }
}

export async function appendExtratoData(
  spreadsheetId: string,
  sheetName: string,
  data: any[][]
): Promise<void> {
  const sheets = getSheetsClient();
  // Define o range onde os dados serão inseridos; "A:Z" supõe que os dados caibam entre as colunas A e Z.
  const range = `${sheetName}!A:Z`;
  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: data },
    });
    console.log("appendExtratoData - Dados detalhados adicionados.");
  } catch (error) {
    console.error("Erro ao fazer append dos dados detalhados:", error);
    throw error;
  }
}

// Retorna os dados da aba "RESUMO" de uma planilha informada
export async function getSummaryData(spreadsheetId: string): Promise<any[][]> {
  const sheets = getSheetsClient();
  const range = projectsSpreadsheet.summarySheet;
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });
    return res.data.values || [];
  } catch (error) {
    console.error("Erro ao obter dados do resumo:", error);
    throw error;
  }
}

// Obtém os itens de orçamento do projeto a partir da aba "ORÇAMENTO E DESPESAS"
export async function getProjectBudgetItems(
  spreadsheetId: string
): Promise<string[]> {
  const sheets = getSheetsClient();
  const range = projectsSpreadsheet.budgetsSheet;
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });
    const data = res.data.values || [];
    const budgetItems: string[] = [];
    // Ignora o cabeçalho (primeira linha)
    for (let i = 1; i < data.length; i++) {
      const cell = data[i][0];
      if (cell && cell !== cell.toUpperCase()) {
        budgetItems.push(cell);
      }
    }
    return budgetItems;
  } catch (error) {
    console.error("Erro ao obter itens de orçamento:", error);
    return [];
  }
}

export async function getProjectDetailsPendenciasCount(
  spreadsheetId: string
): Promise<number> {
  try {
    const result = await getProjectDetailsPendencias(spreadsheetId);
    return result.count;
  } catch (err) {
    throw err;
  }
}

export async function getProjectDetailsPendencias(
  spreadsheetId: string
): Promise<{ count: number; details: Array<{ fornecedor: string; descricao: string; valor: string }> }> {
  try {
    const sheets = getSheetsClient();
    const detailsRange = projectsSpreadsheet.detailsSheet; // ex: "DETALHAMENTO DAS DESPESAS!A:Z"
    const detailsRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: detailsRange,
    });
    const detailsData = detailsRes.data.values || [];
    let countMissing = 0;
    const missingDetails: Array<{ fornecedor: string; descricao: string; valor: string }> = [];
    
    // Data de hoje para filtrar pendências
    const hoje = new Date();
    hoje.setHours(23, 59, 59, 999); // Final do dia
    
    // Considera que a primeira linha é cabeçalho
    for (let i = 1; i < detailsData.length; i++) {
      const rowDetails = detailsData[i];
      const dataPagamento = rowDetails[0]; // coluna A (índice 0) - Data do pagamento
      const cell = rowDetails[10]; // coluna K (índice 10) - Comprovante
      
      // Verifica se tem data de pagamento e se é até hoje
      if (dataPagamento) {
        try {
          const dataFormatada = new Date(dataPagamento);
          if (dataFormatada > hoje) {
            continue; // Pula pagamentos futuros
          }
        } catch (err) {
          // Se não conseguir parsear a data, considera como pendência
        }
      }
      
      // Verifica se falta comprovante
      if (!cell || !cell.toString().startsWith("http")) {
        countMissing++;
        missingDetails.push({
          fornecedor: rowDetails[3] || "", // coluna D (índice 3)
          descricao: rowDetails[4] || "",  // coluna E (índice 4)
          valor: rowDetails[8] || ""       // coluna I (índice 8)
        });
      }
    }
    return { count: countMissing, details: missingDetails };
  } catch (err) {
    console.error(`[getProjectDetailsPendencias] Erro:`, err);
    throw err;
  }
}

// Extrai o ID de uma planilha a partir de uma URL
export function getIdFromUrl(url: string): string {
  if (url) {
    const match = url.match(/[-\w]{15,}/);
    return match ? match[0] : "";
  }
  return "";
}

export async function getSheetDetails(
  sheetId: string,
  tabName: string
): Promise<{ name: string; responsesTabGid: string; rowCount: number }> {
  const sheets = getSheetsClient();
  // Obtém título da planilha e lista de abas
  const spreadsheet = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "properties.title,sheets(properties(sheetId,title))",
  });
  const overallTitle = spreadsheet.data.properties?.title || "Sem nome";
  let responsesTabGid = "";
  const sheetsList = spreadsheet.data.sheets;
  if (!sheetsList) {
    throw new Error("Nenhuma aba encontrada na planilha.");
  }
  // Procura a aba com o título informado
  for (const sheet of sheetsList) {
    const properties = sheet.properties;
    if (properties && properties.title === tabName) {
      responsesTabGid = String(properties.sheetId);
      break;
    }
  }
  if (!responsesTabGid) {
    throw new Error(`A aba "${tabName}" não foi encontrada na planilha.`);
  }
  // Conta o número de linhas preenchidas
  const range = `${tabName}!A:A`;
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range,
  });
  const rowCount = res.data.values ? res.data.values.length : 1;
  return { name: overallTitle, responsesTabGid, rowCount };
}

export async function appendSheetRowAsPromise(
  spreadsheetId: string,
  range: string,
  row: any[]
): Promise<string> {
  const sheets = getSheetsClient();
  try {
    const result = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range,
      key: api_key,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [row] },
    });
    const updatedRange = result.data.updates?.updatedRange || "";
    // console.log( "Linha adicionada com sucesso:", updatedRange );
    return updatedRange;
  } catch (error) {
    console.error("Erro ao adicionar linha na planilha:", error);
    console.error(
      "Detalhes do erro:",
      JSON.stringify(error, Object.getOwnPropertyNames(error))
    );
    return "";
  }
}

export async function updateSpreadsheetCell(
  spreadsheetId: string,
  range: string,
  value: string
): Promise<void> {
  const sheets = getSheetsClient();
  try {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: {
        values: [[value]],
      },
    });
  } catch (error) {
    console.error("Erro ao atualizar célula da planilha:", error);
    throw error;
  }
}

function parseSpreadsheetCurrencyValue(value: string | number | undefined): number | string {
  if (typeof value === "number") {
    return value;
  }

  if (value === undefined || value === null || value === "") {
    return "";
  }

  const normalizedValue = String(value)
    .trim()
    .replace(/\s/g, "")
    .replace(/R\$/gi, "")
    .replace(/\./g, "")
    .replace(",", ".");

  const parsedValue = Number.parseFloat(normalizedValue);
  return Number.isFinite(parsedValue) ? parsedValue : String(value);
}

export async function findRowByRequestId(
  spreadsheetId: string,
  requestId: string
): Promise<number | null> {
  const sheets = getSheetsClient();
  const range = "DETALHAMENTO DAS DESPESAS!K:K";
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });
    const data = res.data.values || [];
    for (let i = 0; i < data.length; i++) {
      const cell = data[i][0];
      if (cell && cell.includes(requestId)) {
        return i + 1; // +1 porque as linhas começam em 1
      }
    }
    return null;
  } catch (error) {
    console.error("Erro ao buscar linha por ID:", error);
    return null;
  }
}

export async function updateSpreadsheet(request: PaymentRequest) {
  const range = "DETALHAMENTO DAS DESPESAS!A1:M";
  const date = toDays();
  let comments = "";
  const parsedUnitValue = parseSpreadsheetCurrencyValue(request.unitValue);
  const parsedValue = parseSpreadsheetCurrencyValue(request.value);
  const spreadsheetUnitValue =
    parsedUnitValue === "" ? parsedValue : parsedUnitValue;
  if (request.transactionType === "Registrar Caixa Físico") {
    comments += `CAIXA FÍSICO ${request.project.account}\n`;
  }
  if (request.transactionType === "Registrar Caixa Digital") {
    comments += `CAIXA DIGITAL ${request.project.account}\n`;
  }
  if (
    request.isRefund &&
    request.refundSupplier &&
    typeof request.refundSupplier !== "string"
  ) {
    comments += `REEMBOLSO À ${request.refundSupplier.nickname} (${request.refundSupplier.name})`;
  }
  const row = [
    request.paymentDate,
    request.budgetItem,
    "",
    request.supplier.name,
    request.description,
    request.quantity || "1",
    request.unitName || "unidade",
    spreadsheetUnitValue,
    parsedValue,
    "⚠️PREENCHER",
    `📂 ID da Solicitação: ${request.id}`,
    date,
    comments,
  ];
  const rowRange = await appendSheetRowAsPromise(
    request.project.spreadsheet_id!,
    range,
    row
  );
  const rowLink = `https://docs.google.com/spreadsheets/d/${request.project
    .spreadsheet_id!}/edit#gid=137441560&range=${rowRange.split("!")[1]}`;
  await updatePaymentRequest(request.id, {
    spreadsheetRange: rowRange,
    confirmed: true,
    rowLink: rowLink,
  });
  return rowLink;
}

// ------------------------------------------------------
// Google Calendar Functions
// ------------------------------------------------------
export async function createEventWithMetadata(
  calendarId: string,
  name: string,
  startDate: string,
  endDate: string,
  location = "",
  description = "",
  workgroup?: number
): Promise<any> {
  const calendar = google.calendar({ version: "v3", auth });
  const eventResource: any = {
    summary: name,
    location,
    description,
    start: {
      dateTime: startDate,
      timeZone: "America/Recife",
    },
    end: {
      dateTime: endDate,
      timeZone: "America/Recife",
    },
  };
  if (workgroup !== undefined) {
    eventResource.extendedProperties = {
      private: {
        workgroup: workgroup.toString(),
      },
    };
  }

  const event = {
    calendarId,
    resource: eventResource,
  };
  try {
    const response = await calendar.events.insert(event);
    console.log("createEventWithMetadata Evento criado");
    return response.data;
  } catch (error) {
    console.error("Erro ao criar evento:", error);
    throw error;
  }
}

export async function createEvent(
  calendarId: string,
  name: string,
  startDate: string,
  endDate: string,
  location = "",
  description = ""
): Promise<any> {
  const calendar = google.calendar({ version: "v3", auth });
  const event = {
    calendarId,
    resource: {
      summary: name,
      location,
      description,
      start: {
        dateTime: startDate,
        timeZone: "America/Recife",
      },
      end: {
        dateTime: endDate,
        timeZone: "America/Recife",
      },
    },
  };
  try {
    const response = await calendar.events.insert(event);
    console.log("createEvent Evento criado:");
    return response.data;
  } catch (error) {
    console.error("Erro ao criar evento:", error);
    throw error;
  }
}

export async function getEventsForPeriod(
  startDate: Date,
  endDate: Date
): Promise<any[]> {
  const calendar = google.calendar({ version: "v3", auth });
  const calendarConfigs = calendars as CalendarConfig[];
  const calendarIds = calendarConfigs.map((calendar) => calendar.id);
  let events: any[] = [];
  for (const calendarId of calendarIds) {
    try {
      const res = await calendar.events.list({
        calendarId,
        timeMin: startDate.toISOString(),
        timeMax: endDate.toISOString(),
        singleEvents: true,
        orderBy: "startTime",
        fields:
          "items(id,summary,location,start,end,htmlLink,extendedProperties)",
      });
      if (res.data.items) {
        events = events.concat(res.data.items);
      }
    } catch (error) {
      console.error(
        `Erro ao listar eventos do calendário ${calendarId}:`,
        error
      );
    }
  }
  return events;
}

export async function getThisMonthGoogleEventIds(): Promise<string[]> {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  
  const events = await getEventsForPeriod(startOfMonth, endOfMonth);
  return events.map(event => event.id);
}

export async function addAttendeeToEvent(
  calendarId: string,
  eventId: string,
  email: string
): Promise<boolean> {
  const calendar = google.calendar({ version: "v3", auth });
  try {
    // Busca o evento atual
    const event = await calendar.events.get({
      calendarId,
      eventId,
    });

    const currentAttendees = event.data.attendees || [];
    
    // Verifica se o email já está na lista
    const alreadyInvited = currentAttendees.some(attendee => attendee.email === email);
    if (alreadyInvited) {
      console.log(`Email ${email} já está convidado para o evento`);
      return true;
    }

    // Adiciona o novo convidado
    const updatedAttendees = [...currentAttendees, { email, responseStatus: 'needsAction' }];

    // Atualiza o evento
    await calendar.events.update({
      calendarId,
      eventId,
      requestBody: {
        ...event.data,
        attendees: updatedAttendees,
      },
      sendUpdates: 'all', // Envia convite por email
    });

    console.log(`Convidado ${email} adicionado ao evento ${eventId}`);
    return true;
  } catch (error) {
    console.error(`Erro ao adicionar convidado ao evento:`, error);
    return false;
  }
}

export async function getEventDetails(
  calendarId: string,
  eventId: string
): Promise<any> {
  const calendar = google.calendar({ version: "v3", auth });
  try {
    const response = await calendar.events.get({
      calendarId,
      eventId,
    });
    return response.data;
  } catch (error) {
    console.error(`Erro ao buscar detalhes do evento:`, error);
    return null;
  }
}

export async function getEventById(eventId: string): Promise<any> {
  console.log("[getEventById] Buscando evento:", eventId);
  const calendar = google.calendar({ version: "v3", auth });
  const calendarConfigs = calendars as CalendarConfig[];
  
  // Primeiro tenta buscar diretamente pelo ID do Google Calendar
  for (const calendarConfig of calendarConfigs) {
    try {
      console.log("[getEventById] Tentando calendário:", calendarConfig.id);
      const response = await calendar.events.get({
        calendarId: calendarConfig.id,
        eventId,
      });
      console.log("[getEventById] Evento encontrado no calendário:", calendarConfig.id);
      return response.data;
    } catch (error) {
      console.log("[getEventById] Erro no calendário", calendarConfig.id, ":", (error as any).message);
      // Continua tentando nos outros calendários
      continue;
    }
  }
  
  // Se não encontrou, pode ser um ID do Firebase, busca no Firebase
  console.log("[getEventById] Tentando buscar no Firebase:", eventId);
  try {
    const snapshot = await admin.database().ref(`calendar/${eventId}`).once('value');
    const eventData = snapshot.val();
    console.log("[getEventById] Dados do Firebase:", eventData);
    
    if (eventData && (eventData.calendarEventId || eventData.googleEventId)) {
      const realEventId = eventData.calendarEventId || eventData.googleEventId;
      console.log("[getEventById] Encontrado ID real no Firebase:", realEventId);
      // Evita recursão infinita - busca diretamente no Google Calendar
      for (const calendarConfig of calendarConfigs) {
        try {
          console.log("[getEventById] Tentando buscar ID real no calendário:", calendarConfig.id);
          const response = await calendar.events.get({
            calendarId: calendarConfig.id,
            eventId: realEventId,
          });
          console.log("[getEventById] Evento real encontrado:", response.data.summary);
          return response.data;
        } catch (error) {
          console.log("[getEventById] Erro ao buscar ID real no calendário", calendarConfig.id, ":", (error as any).message);
          continue;
        }
      }
    }
  } catch (error) {
    console.error(`[getEventById] Erro ao buscar evento no Firebase: ${error}`);
  }
  
  console.error(`[getEventById] Evento ${eventId} não encontrado em nenhum calendário`);
  return null;
}

export async function addEventAttachment(
  eventId: string,
  fileUrl: string,
  fileName: string
): Promise<boolean> {
  const calendar = google.calendar({ version: "v3", auth });
  const calendarConfigs = calendars as CalendarConfig[];
  
  const event = await getEventById(eventId);
  if (!event) {
    console.error(`Evento ${eventId} não encontrado para adicionar anexo`);
    return false;
  }
  
  // Detecta o tipo MIME baseado na URL do arquivo
  let mimeType = "image/jpeg";
  if (fileUrl.includes(".png")) {
    mimeType = "image/png";
  } else if (fileUrl.includes(".gif")) {
    mimeType = "image/gif";
  } else if (fileUrl.includes(".webp")) {
    mimeType = "image/webp";
  }
  
  const attachment = {
    fileUrl: fileUrl,
    title: fileName,
    mimeType: mimeType
  };
  
  const currentAttachments = event.attachments || [];
  const updatedAttachments = [...currentAttachments, attachment];
  
  for (const calendarConfig of calendarConfigs) {
    try {
      await calendar.events.update({
        calendarId: calendarConfig.id,
        eventId: event.id,
        requestBody: {
          ...event,
          attachments: updatedAttachments
        },
        supportsAttachments: true
      });
      
      console.log(`Anexo adicionado ao evento ${event.id}`);
      return true;
    } catch (error) {
      continue;
    }
  }
  
  return false;
}

export async function updateEventWorkgroup(
  eventId: string,
  workgroupId: string
): Promise<boolean> {
  const calendar = google.calendar({ version: "v3", auth });
  const calendarConfigs = calendars as CalendarConfig[];
  
  // Primeiro tenta buscar o evento real
  const event = await getEventById(eventId);
  if (!event) {
    console.error(`Evento ${eventId} não encontrado para atualizar workgroup`);
    return false;
  }
  
  // Encontra o calendário correto
  for (const calendarConfig of calendarConfigs) {
    try {
      // Atualiza com o workgroup
      await calendar.events.update({
        calendarId: calendarConfig.id,
        eventId: event.id,
        requestBody: {
          ...event,
          extendedProperties: {
            ...event.extendedProperties,
            private: {
              ...event.extendedProperties?.private,
              workgroup: workgroupId,
            },
          },
        },
      });
      
      console.log(`Evento ${event.id} atribuído ao workgroup ${workgroupId}`);
      return true;
    } catch (error) {
      // Continua tentando nos outros calendários
      continue;
    }
  }
  
  console.error(`Erro ao atualizar evento ${eventId}`);
  return false;
}

// ------------------------------------------------------
// Google Docs Functions
// ------------------------------------------------------
export async function createDocument(title: string): Promise<any> {
  const docs = google.docs({ version: "v1", auth });
  try {
    const response = await docs.documents.create({
      requestBody: { title },
    });
    console.log("Documento criado:", response.data);
    return response.data;
  } catch (error) {
    console.error("Erro ao criar documento:", error);
    throw error;
  }
}

// ------------------------------------------------------
// Google Slides Functions
// ------------------------------------------------------
export async function createPresentation(title: string): Promise<any> {
  const slides = google.slides({ version: "v1", auth });
  try {
    const response = await slides.presentations.create({
      requestBody: { title },
    });
    console.log("Apresentação criada:", response.data);
    return response.data;
  } catch (error) {
    console.error("Erro ao criar apresentação:", error);
    throw error;
  }
}

// ------------------------------------------------------
// Google Forms Functions
// ------------------------------------------------------
export async function createForm(title: string): Promise<any> {
  const drive = google.drive({ version: "v3", auth });
  try {
    const fileMetadata = {
      name: title,
      mimeType: "application/vnd.google-apps.form",
    };
    const response = await drive.files.create({
      requestBody: fileMetadata,
      fields: "id",
    });
    console.log("createForm Formulário criado:");
    return response.data;
  } catch (error) {
    console.error("Erro ao criar formulário:", error);
    throw error;
  }
}
