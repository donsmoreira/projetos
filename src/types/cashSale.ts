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
  service_id: string | null;
  product_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  total: number;
}

/** Parcela do crediário, como foi combinada na venda */
export interface SaleParcel {
  due_date: string;
  amount: number;
}

/** Uma forma de pagamento da venda (a venda pode ter várias) */
export interface CashSalePayment {
  id: string;
  position: number;
  method: SalePaymentMethod;
  /** Parte da venda paga nesta forma */
  amount: number;
  received_amount: number | null;
  change_amount: number;
  card_brand: string | null;
  /** Nome da maquininha na hora da venda */
  card_machine_name: string | null;
  installments: number;
  fee_amount: number;
  net_amount: number;
  parcels: SaleParcel[] | null;
}

export interface CashSale {
  id: string;
  number: number;
  created_at: string;
  cash_session_id: string;
  cash_account_id: string;
  client_id: string | null;
  client_name: string | null;
  /** CPF/CNPJ informado na venda, só os números */
  client_document: string | null;
  status: CashSaleStatus;
  subtotal: number;
  discount: number;
  total: number;
  change_amount: number;
  cancel_reason: string | null;
  items: CashSaleItem[];
  payments: CashSalePayment[];
}

/** Pagamento preenchido na tela, pronto para enviar */
export interface SalePaymentData {
  method: SalePaymentMethod;
  amount: number;
  received: number | null;
  bankAccountId: string | null;
  cardBrand: string | null;
  cardMachineId: string | null;
  installments: number;
  /** Só no crediário */
  parcels: SaleParcel[] | null;
}

/** Consulta da Psicologia finalizada e ainda não recebida */
export interface OpenConsultation {
  charge_id: string;
  client_id: string;
  client_name: string;
  /** "Atendimento de dd/mm/aaaa", "Pacote de n atendimentos" */
  description: string;
  charge_date: string;
  amount: number;
}

export interface CashSaleData {
  cashAccountId: string;
  /** unitPrice: só quando o preço foi alterado nesta venda */
  items: { kind: "produto" | "servico"; id: string; quantity: number; unitPrice: number | null }[];
  /** Consultas recebidas nesta venda */
  consultationIds: string[];
  /** Total que a pessoa viu na tela (o banco confere se o preço não mudou) */
  expectedTotal: number;
  discount: number;
  clientId: string | null;
  /** CPF/CNPJ informado na venda, só os números ("" = não informou) */
  clientDocument: string;
  payments: SalePaymentData[];
}
