import { normalizeWorkgroups, validChatId, validFolderId } from "./workgroupRegistry";

interface LegacyGroup {
  value: string;
  label: string;
  folderId: string;
  folderUrl?: string;
}

export interface MigrationProposal {
  firebaseKey: string;
  missing: Record<string, string>;
  conflicts: string[];
}

// Somente planejamento: nunca grava no Firebase, nem cria/renomeia registros.
export function planWorkgroupMigration(
  legacy: LegacyGroup[],
  current: Record<string, unknown>
): { proposals: MigrationProposal[]; review: string[] } {
  const proposals: MigrationProposal[] = [];
  const review: string[] = [];
  if (!current || typeof current !== "object" || Array.isArray(current)) {
    throw new Error("INVALID_WORKGROUPS_EXPORT");
  }
  for (const old of legacy) {
    if (!validChatId(old.value) || !validFolderId(old.folderId)) {
      review.push(`JSON inválido: ${old.label}`);
      continue;
    }
    const matches = Object.entries(current).filter(([key, value]) => {
      const entry = value as any;
      return key === old.label || entry?.title === old.label || entry?.chatId === old.value;
    });
    if (matches.length !== 1) {
      review.push(`Sem correspondência única: ${old.label}`);
      continue;
    }
    const [firebaseKey, value] = matches[0];
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      review.push(`Registro não estruturado: ${firebaseKey}`);
      continue;
    }
    const entry = value as Record<string, unknown>;
    const missing: Record<string, string> = {};
    const conflicts: string[] = [];
    const candidate: Record<string, string | undefined> = {
      chatId: old.value, title: old.label, folderId: old.folderId, folderUrl: old.folderUrl,
    };
    for (const [field, proposed] of Object.entries(candidate)) {
      if (proposed === undefined) continue;
      if (entry[field] === undefined || entry[field] === null) {
        // Não adicionar URL antiga a uma pasta institucional já diferente.
        if (field === "folderUrl" && entry.folderId && entry.folderId !== old.folderId) {
          conflicts.push(field);
        } else {
          missing[field] = proposed;
        }
      } else if (entry[field] !== proposed) {
        conflicts.push(field);
      }
    }
    const validationErrors: string[] = [];
    const normalized = normalizeWorkgroups(
      { ...current, [firebaseKey]: { ...entry, ...missing } },
      (code, keys) => {
        if (keys.includes(firebaseKey)) validationErrors.push(code);
      }
    );
    if (validationErrors.length || !normalized.some(group => group.firebaseKey === firebaseKey)) {
      review.push(`Proposta inválida/ambígua: ${firebaseKey}`);
      continue;
    }
    proposals.push({ firebaseKey, missing, conflicts });
  }
  // Se vários itens do JSON apontam para o mesmo registro, não propor nenhuma escrita.
  const counts = new Map<string, number>();
  for (const proposal of proposals) counts.set(proposal.firebaseKey, (counts.get(proposal.firebaseKey) || 0) + 1);
  const unique = proposals.filter(proposal => {
    if (counts.get(proposal.firebaseKey) === 1) return true;
    review.push(`Múltiplos itens do JSON: ${proposal.firebaseKey}`);
    return false;
  });
  const combined = { ...current };
  for (const proposal of unique) {
    combined[proposal.firebaseKey] = {
      ...current[proposal.firebaseKey] as Record<string, unknown>, ...proposal.missing,
    };
  }
  const validKeys = new Set(normalizeWorkgroups(combined, () => {}).map(group => group.firebaseKey));
  return {
    proposals: unique.filter(proposal => {
      if (validKeys.has(proposal.firebaseKey)) return true;
      review.push(`Conflito entre propostas: ${proposal.firebaseKey}`);
      return false;
    }),
    review,
  };
}
