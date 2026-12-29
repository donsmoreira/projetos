/**
 * Filtros das telas de Contas a Pagar e Contas a Receber.
 * As duas usam a mesma lógica; muda só o nome do status de baixa ("pago" / "recebido").
 */

import { getDescendantIds } from "./accountTree";
import type { TreeItem } from "./accountTree";

export type EntryLike = {
  status: string;
  description: string;
  document_number?: string | null;
  is_boleto?: boolean;
  category: string | null;
  management_account_id: string | null;
  cost_center_id?: string | null;
  profit_center_id?: string | null;
  business_unit_id?: string | null;
  issue_date: string;
  due_date: string;
  payment_date: string | null;
  receipt_date?: string | null;
};

/** Situação no filtro: em aberto se divide em vencida e dentro do prazo */
export type EntrySituation =
  | "todos"
  | "aberto"
  | "vencida"
  | "no_prazo"
  | "baixada"
  | "renegociada";

export type EntryDateField = "vencimento" | "emissao" | "baixa";

export type EntryFiltersState = {
  dateField: EntryDateField;
  startDate: string;
  endDate: string;
  situation: EntrySituation;
  document: string;
  /** "" = todos · "sim" = só boleto · "nao" = sem boleto */
  boleto: "" | "sim" | "nao";
  /** id da conta gerencial ("" = todas, "sem" = sem conta gerencial) */
  managementAccount: string;
  /** Centro de custos (pagar) ou de lucros (receber): "" = todos, "sem" = sem centro */
  center: string;
  /** Unidade de negócios: "" = todas, "sem" = sem unidade */
  businessUnit: string;
  /** id do cliente ou fornecedor ("" = todos) */
  party: string;
  /** Texto livre (descrição) */
  search: string;
};

export const EMPTY_ENTRY_FILTERS: EntryFiltersState = {
  dateField: "vencimento",
  startDate: "",
  endDate: "",
  situation: "todos",
  document: "",
  boleto: "",
  managementAccount: "",
  center: "",
  businessUnit: "",
  party: "",
  search: ""
};

/** Endereço que abre a lista já mostrando só as vencidas (atalho do Dashboard) */
export const OVERDUE_QUERY = "?situacao=vencida";

export function getInitialEntryFilters(): EntryFiltersState {
  return new URLSearchParams(window.location.search).get("situacao") === "vencida"
    ? { ...EMPTY_ENTRY_FILTERS, situation: "vencida" }
    : EMPTY_ENTRY_FILTERS;
}

export function todayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .split("T")[0];
}

/** Conta em aberto com o vencimento já passado */
export function isOverdue(entry: Pick<EntryLike, "status" | "due_date">, today = todayISO()) {
  return entry.status === "pendente" && entry.due_date < today;
}

/** Minúsculas e sem acento */
function normalize(text: string | null | undefined) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Só letras e números (NF-0123 e nf 0123 viram "nf0123") */
function compact(text: string | null | undefined) {
  return normalize(text).replace(/[^a-z0-9]/g, "");
}

/** Lista sem repetidos, em ordem alfabética, para as opções dos filtros */
export function uniqueOptions(pairs: [string | null | undefined, string][]) {
  const map = new Map<string, string>();

  for (const [id, name] of pairs) {
    if (id && !map.has(id)) {
      map.set(id, name || "—");
    }
  }

  return [...map.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export function countActiveFilters(filters: EntryFiltersState) {
  return [
    filters.startDate || filters.endDate,
    filters.situation !== "todos",
    filters.document.trim(),
    filters.boleto,
    filters.managementAccount,
    filters.center,
    filters.businessUnit,
    filters.party,
    filters.search.trim()
  ].filter(Boolean).length;
}

/** Confere centro/unidade: o item escolhido vale junto com os subitens dele */
export function dimensionMatcher(choice: string, dimensions: TreeItem[]): (id: string | null | undefined) => boolean {
  if (!choice) return () => true;
  if (choice === "sem") return id => !id;

  const ids = getDescendantIds(dimensions, choice).add(choice);
  return id => Boolean(id && ids.has(id));
}

export function filterEntries<T extends EntryLike>(
  entries: T[],
  filters: EntryFiltersState,
  partyIdOf: (entry: T) => string,
  partyNameOf: (entry: T) => string,
  dimensions: TreeItem[] = []
): T[] {
  const today = todayISO();
  const words = normalize(filters.search).split(/\s+/).filter(Boolean);
  const document = compact(filters.document);
  const matchesCenter = dimensionMatcher(filters.center, dimensions);
  const matchesUnit = dimensionMatcher(filters.businessUnit, dimensions);

  return entries.filter(entry => {
    // Período (pela data escolhida)
    const date =
      filters.dateField === "emissao"
        ? entry.issue_date
        : filters.dateField === "baixa"
          ? entry.payment_date ?? entry.receipt_date ?? null
          : entry.due_date;

    if (filters.startDate || filters.endDate) {
      if (!date) return false;
      if (filters.startDate && date < filters.startDate) return false;
      if (filters.endDate && date > filters.endDate) return false;
    }

    // Situação
    switch (filters.situation) {
      case "aberto":
        if (entry.status !== "pendente") return false;
        break;
      case "vencida":
        if (!isOverdue(entry, today)) return false;
        break;
      case "no_prazo":
        if (entry.status !== "pendente" || entry.due_date < today) return false;
        break;
      case "baixada":
        if (entry.status !== "pago" && entry.status !== "recebido") return false;
        break;
      case "renegociada":
        if (entry.status !== "renegociada") return false;
        break;
    }

    if (document && !compact(entry.document_number).includes(document)) return false;

    if (filters.boleto === "sim" && !entry.is_boleto) return false;
    if (filters.boleto === "nao" && entry.is_boleto) return false;

    if (filters.managementAccount === "sem" && entry.management_account_id) return false;
    if (
      filters.managementAccount &&
      filters.managementAccount !== "sem" &&
      entry.management_account_id !== filters.managementAccount
    ) {
      return false;
    }

    if (!matchesCenter(entry.cost_center_id ?? entry.profit_center_id)) return false;
    if (!matchesUnit(entry.business_unit_id)) return false;

    if (filters.party && partyIdOf(entry) !== filters.party) return false;

    if (words.length > 0) {
      const text = normalize(
        [entry.description, partyNameOf(entry), entry.category, entry.document_number].join(" ")
      );
      if (!words.every(word => text.includes(word))) return false;
    }

    return true;
  });
}
