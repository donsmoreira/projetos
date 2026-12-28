export type CardKind = "debito" | "credito";

/** Taxa opcional da máquina. Ex.: Visa, crédito, de 1x a 3x, 2,99% */
export interface CardMachineRate {
  /** "" = todas as bandeiras */
  brand: string;
  kind: CardKind;
  from: number;
  to: number;
  rate: number;
}

/** Máquina de cartão: banco que recebe, prazos (em dias) e taxas opcionais */
export interface CardMachineData {
  name: string;
  bankAccountId: string;
  /** Centro de lucros das vendas nesta máquina ("" = sem) */
  profitCenterId: string;
  debitDays: number;
  creditDays: number;
  rates: CardMachineRate[];
}

export interface CardMachine extends CardMachineData {
  id: string;
}
