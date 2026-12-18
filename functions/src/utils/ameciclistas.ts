export function getAmeciclistasWebBaseUrl(): string {
  const raw = (process.env.AMECICLISTAS_WEB_URL || "").trim();
  const base = raw || "https://ameciclistas.ameciclo.org";
  return base.replace(/\/+$/, "");
}

export function normalizeDocumentType(documentType: string): string {
  return documentType.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function buildGoogleDriveSelectUrl(params: {
  workgroupId: string;
  documentId: string;
  documentType: string;
  documentTitle: string;
}): string {
  const base = getAmeciclistasWebBaseUrl();
  const url = new URL("/google-drive", base);
  url.searchParams.set("mode", "select");
  url.searchParams.set("group", params.workgroupId);
  url.searchParams.set("documentId", params.documentId);
  url.searchParams.set("documentType", normalizeDocumentType(params.documentType));
  url.searchParams.set("documentTitle", params.documentTitle);
  return url.toString();
}

export function getDocumentUrl(documentType: string, documentId: string): string {
  switch (normalizeDocumentType(documentType)) {
    case "documento":
      return `https://docs.google.com/document/d/${documentId}/edit`;
    case "apresentacao":
      return `https://docs.google.com/presentation/d/${documentId}/edit`;
    case "planilha":
      return `https://docs.google.com/spreadsheets/d/${documentId}/edit`;
    case "formulario":
      return `https://docs.google.com/forms/d/${documentId}/edit`;
    default:
      return `https://drive.google.com/file/d/${documentId}/view`;
  }
}

export function getWorkgroupFolderUrl(folderId: string, folderUrl?: string): string {
  return folderUrl || `https://drive.google.com/drive/folders/${folderId}`;
}
