// Sem dependências Firebase: validação/cache testáveis sem credenciais ou rede.
export interface WorkgroupConfig {
  value: string;
  label: string;
  firebaseKey: string;
  folderId?: string;
  folderUrl?: string;
  labels?: Record<string, boolean>;
  driveEnabled?: boolean;
}

export interface DriveWorkgroupConfig extends WorkgroupConfig {
  folderId: string;
}

type Diagnostic = (code: string, keys: string[]) => void;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function validChatId(value: unknown): value is string {
  return typeof value === "string" && /^-[1-9]\d*$/.test(value) &&
    Number.isSafeInteger(Number(value));
}

export function validFolderId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value);
}

export function isDriveWorkgroup(group: WorkgroupConfig): group is DriveWorkgroupConfig {
  return group.driveEnabled !== false && validFolderId(group.folderId);
}

export function normalizeWorkgroups(raw: unknown, diagnose: Diagnostic): WorkgroupConfig[] {
  if (raw === null) return [];
  if (!isRecord(raw)) throw new Error("WORKGROUPS_INVALID_ROOT");
  const owners = new Map<string, string[]>();
  // Conta também registros desativados/inválidos para nunca liberar um chat ambíguo.
  for (const [key, entry] of Object.entries(raw)) {
    const chatId = isRecord(entry) ? entry.chatId : entry;
    if (typeof chatId === "string" || typeof chatId === "number") {
      const numeric = Number(chatId);
      const id = Number.isSafeInteger(numeric) && numeric < 0 ? String(numeric) : String(chatId).trim();
      owners.set(id, [...(owners.get(id) || []), key]);
    }
  }
  const result: WorkgroupConfig[] = [];
  for (const [firebaseKey, entry] of Object.entries(raw)) {
    if (!isRecord(entry) || !validChatId(entry.chatId)) {
      diagnose("INVALID_RECORD_OR_CHAT_ID", [firebaseKey]);
      continue;
    }
    if ((owners.get(entry.chatId) || []).length !== 1) {
      diagnose("DUPLICATE_CHAT_ID", owners.get(entry.chatId)!);
      continue;
    }
    const { title, folderId, folderUrl, labels, driveEnabled } = entry;
    if ((title !== undefined && typeof title !== "string") ||
        (folderId !== undefined && !validFolderId(folderId)) ||
        (driveEnabled !== undefined && typeof driveEnabled !== "boolean") ||
        (labels !== undefined && (!isRecord(labels) ||
          Object.values(labels).some(value => typeof value !== "boolean"))) ||
        (folderUrl !== undefined && !validFolderUrl(folderUrl, folderId))) {
      diagnose("INVALID_CONFIG", [firebaseKey]);
      continue;
    }
    result.push(Object.freeze({
      value: entry.chatId,
      label: (title as string | undefined) || firebaseKey,
      firebaseKey,
      ...(folderId !== undefined ? { folderId: folderId as string } : {}),
      ...(folderUrl !== undefined ? { folderUrl: folderUrl as string } : {}),
      ...(labels !== undefined ? { labels: Object.freeze({ ...labels as Record<string, boolean> }) } : {}),
      ...(driveEnabled !== undefined ? { driveEnabled: driveEnabled as boolean } : {}),
    }));
  }
  return result;
}

function validFolderUrl(value: unknown, folderId: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    const match = url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]+)\/?$/);
    return url.protocol === "https:" && url.hostname === "drive.google.com" &&
      !url.username && !url.password && !url.port && !!match &&
      (folderId === undefined || match[1] === folderId);
  } catch {
    return false;
  }
}

export class WorkgroupRegistry {
  private cached?: { groups: WorkgroupConfig[]; expiresAt: number };
  private loading?: Promise<WorkgroupConfig[]>;
  private generation = 0;

  constructor(
    private readonly read: () => Promise<unknown>,
    private readonly diagnose: Diagnostic,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 60_000
  ) {}

  invalidate(): void {
    this.generation++;
    this.cached = undefined;
    this.loading = undefined;
  }

  async list(): Promise<WorkgroupConfig[]> {
    if (this.cached && this.now() < this.cached.expiresAt) return [...this.cached.groups];
    if (this.loading) {
      const generation = this.generation;
      const groups = await this.loading;
      return generation === this.generation ? [...groups] : this.list();
    }
    const generation = this.generation;
    const loading = (async () => {
      try {
        const groups = normalizeWorkgroups(await this.read(), this.diagnose);
        if (generation === this.generation) {
          this.cached = { groups, expiresAt: this.now() + this.ttlMs };
        }
        return groups;
      } catch {
        // Nunca logar o erro do SDK (pode conter URLs/credenciais).
        this.diagnose("CONFIG_UNAVAILABLE_OR_INVALID", []);
        throw new Error("WORKGROUPS_UNAVAILABLE");
      }
    })();
    this.loading = loading;
    try {
      const groups = await loading;
      // Uma leitura invalidada em voo não pode autorizar com dados antigos.
      return generation === this.generation ? [...groups] : this.list();
    } finally {
      if (this.loading === loading) this.loading = undefined;
    }
  }

  async byChatId(chatId: number | string): Promise<WorkgroupConfig | undefined> {
    return (await this.list()).find(group => group.value === String(chatId));
  }

  async byName(name: string): Promise<WorkgroupConfig | undefined> {
    const normalized = name.toLocaleLowerCase("pt-BR");
    const matches = (await this.list()).filter(group =>
      group.firebaseKey.toLocaleLowerCase("pt-BR") === normalized ||
      group.label.toLocaleLowerCase("pt-BR") === normalized);
    if (matches.length > 1) {
      this.diagnose("AMBIGUOUS_NAME", matches.map(group => group.firebaseKey));
      return undefined;
    }
    return matches[0];
  }
}
