import type { SalePaymentMethod } from "./cashSale";

/** Formas de receber um crediário: dívida não se paga com outra dívida (crédito ou crediário) */
export type ReceiptMethod = Exclude<SalePaymentMethod, "credito" | "crediario">;

/** Recebimento de crediário feito no Caixa: uma ou várias contas do mesmo cliente */
export interface CashReceipt {
  id: string;
  created_at: string;
  cash_session_id: string;
  cash_account_id: string;
  client_name: string;
  status: "ativo" | "estornado";
  method: ReceiptMethod;
  amount: number;
  change_amount: number;
  card_brand: string | null;
  card_machine_name: string | null;
  installments: number;
  fee_amount: number;
  net_amount: number;
  /** Contas pagas */
  entries: { description: string; amount: number }[];
}

export interface CashReceiptData {
  cashAccountId: string;
  receivableIds: string[];
  /** Total das contas que a pessoa viu na tela (o banco confere se não mudou) */
  expectedTotal: number;
  value: number;
  method: ReceiptMethod;
  /** Valor menor que o total: true = o resto continua em aberto; false = quitada com desconto */
  keepRestOpen: boolean;
  received: number | null;
  bankAccountId: string | null;
  cardMachineId: string | null;
  cardBrand: string | null;
}
