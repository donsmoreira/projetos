import { useState } from "react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { deleteClinicalRow, saveClinicalRow } from "../../services/psychClinicalService";
import type { ClinicalTable } from "../../types/psychClinical";

/** Abrir, salvar e excluir os registros sigilosos de uma aba. */
export function useClinicalRows<T extends { id: string }>(
  table: ClinicalTable,
  patientId: string,
  onChanged: () => Promise<void>
) {
  // "novo" = registro novo; null = janela fechada
  const [editing, setEditing] = useState<T | "novo" | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(values: Record<string, string | number | null>) {
    await saveClinicalRow(table, patientId, editing === "novo" || !editing ? null : editing.id, values);
    await onChanged();
  }

  async function run(action: () => Promise<void>) {
    try {
      setBusy(true);
      await action();
      await onChanged();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }

  /** Muda um registro direto na lista, sem abrir a janela */
  const change = (id: string, values: Record<string, string | number | null>) =>
    void run(() => saveClinicalRow(table, patientId, id, values));

  async function remove(id: string, question: string) {
    const confirmed = await appConfirm(`${question} Não dá para desfazer.`, {
      title: "Excluir",
      confirmLabel: "Excluir",
      tone: "danger"
    });

    if (confirmed) await run(() => deleteClinicalRow(table, id));
  }

  return {
    editing,
    current: editing === "novo" ? null : editing,
    open: (row: T | "novo") => setEditing(row),
    close: () => setEditing(null),
    save,
    change,
    remove: (id: string, question: string) => void remove(id, question),
    busy
  };
}
