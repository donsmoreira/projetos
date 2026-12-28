import type { CardKind, CardMachine, CardMachineRate } from "../types/cardMachine";

/** Maior número de parcelas no cartão de crédito */
export const MAX_CARD_INSTALLMENTS = 24;

/** Taxa da venda: a da bandeira; sem ela, a de todas as bandeiras (igual ao banco de dados). */
export function findCardRate(machine: CardMachine, kind: CardKind, brand: string, count: number) {
  const matches = machine.rates.filter(rate => rate.kind === kind && count >= rate.from && count <= rate.to);
  return matches.find(rate => rate.brand === brand) ?? matches.find(rate => rate.brand === "");
}

export function formatRate(rate: number) {
  return `${rate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/** Ex.: "Débito", "Crédito 1x", "Crédito 1x a 3x" */
export function rateKindLabel({ kind, from, to }: CardMachineRate) {
  if (kind === "debito") {
    return "Débito";
  }

  return from === to ? `Crédito ${from}x` : `Crédito ${from}x a ${to}x`;
}
