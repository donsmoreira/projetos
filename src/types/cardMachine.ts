/** Máquina de cartão de uma bandeira: banco que recebe, taxas (em %) e prazos (em dias) */
export interface CardMachineData {
  name: string;
  brand: string;
  bankAccountId: string;
  /** Centro de lucros das vendas nesta máquina ("" = sem) */
  profitCenterId: string;
  debitRate: number;
  debitDays: number;
  creditRate: number;
  creditInstallmentRate: number;
  creditDays: number;
}

export interface CardMachine extends CardMachineData {
  id: string;
}
