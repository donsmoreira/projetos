import type { CardKind, CardMachine } from "../../../types/cardMachine";
import type { SaleParcel, SalePaymentData, SalePaymentMethod } from "../../../types/cashSale";
import { formatCurrency } from "../../../utils/currency";
import { addMonthsToDate } from "../../../utils/date";
import { todayISO } from "../../../utils/entryFilters";
import { parcelCents, toCents } from "../../../utils/salePayment";

export type PaymentTab = "dinheiro" | "pix" | "cartao" | "crediario";

/** Forma de pagamento que está sendo preenchida */
export type PaymentDraft = {
  tab: PaymentTab;
  /** null: tudo o que falta pagar */
  amount: number | null;
  received: number;
  bankAccountId: string;
  cardKind: CardKind;
  brand: string;
  machineId: string;
  creditCount: number;
  crediarioCount: number;
  firstDue: string;
  /** Valores (centavos) das primeiras parcelas, mudados à mão; valem para este total */
  fixed: { total: number; values: number[] };
  /** Datas mudadas à mão, pela posição da parcela */
  dues: Record<number, string>;
};

export function emptyDraft(bankAccountId: string, tab: PaymentTab = "dinheiro"): PaymentDraft {
  return {
    tab,
    amount: null,
    received: 0,
    bankAccountId,
    cardKind: "credito",
    brand: "",
    machineId: "",
    creditCount: 1,
    crediarioCount: 1,
    firstDue: addMonthsToDate(todayISO(), 1),
    fixed: { total: 0, values: [] },
    dues: {}
  };
}

/** Com uma máquina só, ela já fica escolhida. */
export function draftMachine(draft: PaymentDraft, machines: CardMachine[]) {
  return machines.length === 1 ? machines[0] : machines.find(option => option.id === draft.machineId);
}

/** Parcelas do crediário com valor (centavos) e data de cada uma. */
export function draftParcels(draft: PaymentDraft, cents: number) {
  // Mudou o valor no crediário: divide de novo
  const fixed = draft.fixed.total === cents ? draft.fixed.values : [];

  return parcelCents(cents, draft.crediarioCount, fixed).map((value, index) => ({
    value,
    due: draft.dues[index] ?? (draft.firstDue ? addMonthsToDate(draft.firstDue, index) : "")
  }));
}

function validateParcels(parcels: { value: number; due: string }[]) {
  for (const [index, { value, due }] of parcels.entries()) {
    if (value <= 0) {
      // Zero digitado nesta parcela, ou as de cima já levaram todo o valor
      const above = parcels.slice(0, index).reduce((sum, parcel) => sum + parcel.value, 0);
      const total = parcels.reduce((sum, parcel) => sum + parcel.value, 0);

      return above >= total
        ? "As parcelas já passam do valor no crediário. Diminua uma delas."
        : `A ${index + 1}ª parcela precisa ter um valor maior que zero.`;
    }

    if (!due) {
      return `Informe a data da ${index + 1}ª parcela.`;
    }

    if (due < todayISO()) {
      return `A ${index + 1}ª parcela não pode vencer antes de hoje.`;
    }

    if (index > 0 && due < parcels[index - 1].due) {
      return `A ${index + 1}ª parcela não pode vencer antes da ${index}ª.`;
    }
  }

  return "";
}

/** O que falta preencher nesta forma ("" = tudo certo). */
export function validateDraft(draft: PaymentDraft, cents: number, machines: CardMachine[], hasClient: boolean) {
  switch (draft.tab) {
    case "dinheiro":
      return toCents(draft.received) < cents
        ? `Falta dinheiro: o valor recebido é menor que ${formatCurrency(cents / 100)}.`
        : "";

    case "pix":
      return draft.bankAccountId ? "" : "Escolha a conta que recebe o Pix.";

    case "cartao":
      if (!draft.brand) {
        return "Escolha a bandeira do cartão.";
      }

      return machines.length > 1 && !draftMachine(draft, machines) ? "Escolha a maquininha." : "";

    case "crediario":
      return hasClient
        ? validateParcels(draftParcels(draft, cents))
        : "No crediário, escolha o cliente em Venda atual (não pode ser Consumidor final).";
  }
}

export function draftToPayment(draft: PaymentDraft, cents: number, machines: CardMachine[]): SalePaymentData {
  const method: SalePaymentMethod = draft.tab === "cartao" ? draft.cardKind : draft.tab;
  const parcels: SaleParcel[] | null = method === "crediario"
    ? draftParcels(draft, cents).map(({ value, due }) => ({ due_date: due, amount: value / 100 }))
    : null;

  return {
    method,
    amount: cents / 100,
    received: method === "dinheiro" ? draft.received : null,
    bankAccountId: method === "pix" ? draft.bankAccountId : null,
    cardBrand: draft.tab === "cartao" ? draft.brand : null,
    cardMachineId: draft.tab === "cartao" ? draftMachine(draft, machines)?.id ?? null : null,
    installments: method === "credito" ? draft.creditCount : parcels?.length ?? 1,
    parcels
  };
}
