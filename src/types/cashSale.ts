export type SalePaymentMethod =
  | "dinheiro"
  | "pix"
  | "debito"
  | "credito"
  | "crediario";

export type CashSaleStatus = "finalizada" | "cancelada";

export interface CashSaleItem {
  id: string;
  position: number;
  description: string;
  quantity: number;
  unit_price: number;
  total: number;
}

export interface CashSale {
  id: string;
  number: number;
  created_at: string;
  cash_session_id: string;
  cash_account_id: string;
  client_name: string | null;
  status: CashSaleStatus;
  payment_method: SalePaymentMethod;
  card_brand: string | null;
  /** Nome da maquininha na hora da venda */
  card_machine_name?: string | null;
  installments: number;
  subtotal: number;
  discount: number;
  total: number;
  change_amount: number;
  fee_amount: number;
  net_amount: number;
  cancel_reason: string | null;
  items: CashSaleItem[];
}

export interface CashSaleData {
  cashAccountId: string;
  items: { serviceId: string; quantity: number }[];
  /** Total que a pessoa viu na tela (o banco confere se o preço não mudou) */
  expectedTotal: number;
  discount: number;
  clientId: string | null;
  paymentMethod: SalePaymentMethod;
  received: number | null;
  bankAccountId: string | null;
  cardBrand: string | null;
  cardMachineId: string | null;
  installments: number;
  firstDueDate: string | null;
}

/** Maquininha de uma bandeira: banco que recebe, taxas (em %) e prazos (em dias) */
export interface CardMachineData {
  name: string;
  brand: string;
  bankAccountId: string;
  debitRate: number;
  debitDays: number;
  creditRate: number;
  creditInstallmentRate: number;
  creditDays: number;
}

export interface CardMachine extends CardMachineData {
  id: string;
}
