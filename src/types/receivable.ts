import type { EntryManagementAccount } from "./payable";

export type ReceivableStatus =
  | "pendente"
  | "recebido"
  | "renegociada";

export type ReceivablePaymentMethod =
  | "banco"
  | "caixa"
  | null;

export interface ReceivableClient {
  id: string;
  name: string;
  document?: string | null;
}

export interface ReceivableBankAccount {
  id: string;
  name: string;
  bank: string | null;
  account_type?: "banco" | "caixa";
}

export interface Receivable {
  id: string;
  user_id: string;

  /** Vazio só em venda do Caixa para consumidor final */
  client_id: string | null;
  /** Venda do Caixa que criou a conta */
  sale_id?: string | null;
  description: string;
  /** Nº do documento (boleto, nota fiscal, recibo) */
  document_number?: string | null;
  /** A dívida é recebida por boleto */
  is_boleto?: boolean;
  category: string | null;
  management_account_id: string | null;
  /** Centro de lucros (opcional) */
  profit_center_id?: string | null;
  /** Unidade de negócios (opcional) */
  business_unit_id?: string | null;

  original_value: number;
  interest: number;
  penalty: number;

  issue_date: string;
  due_date: string;

  notes: string | null;

  status: ReceivableStatus;

  payment_method: ReceivablePaymentMethod;
  payment_date: string | null;
  receipt_date: string | null;
  received_value: number | null;
  payment_notes: string | null;

  bank_account_id: string | null;
  bank_transaction_id: string | null;

  installment_group_id: string | null;
  installment_index: number;
  installment_count: number;

  /** Conta de origem, quando esta é o restante de uma baixa parcial */
  partial_of?: string | null;
  /** Baixada em lote junto com outras (mesmo id) */
  batch_id?: string | null;
  /** Conta antiga: renegociação para a qual foi */
  renegotiation_id?: string | null;
  /** Conta nova: renegociação que a criou */
  renegotiated_from?: string | null;
  /** Entrada de uma renegociação (já nasce recebida) */
  down_payment?: boolean;
  /** Paga no Caixa: o recebimento de crediário dela */
  cash_receipt_id?: string | null;
  /** Conta da operadora do cartão, criada por um recebimento de crediário */
  card_receipt_id?: string | null;
  /** Conta de contrato (uma por mês) */
  contract?: boolean;

  clients: ReceivableClient | null;
  bank_accounts: ReceivableBankAccount | null;
  management_accounts: EntryManagementAccount | null;
  /** Venda do Caixa: banco que recebe (o da maquininha, no cartão) */
  cash_sale_payments?: { bank_account_id: string | null; method?: string } | null;

  created_at?: string;
  updated_at?: string;
}

export interface ReceivableFormData {
  clientId: string;
  description: string;
  documentNumber: string;
  isBoleto: boolean;
  /** Caminho da conta gerencial, guardado como texto (ex.: "RECEITAS › TRABALHO CLT") */
  category: string;
  managementAccountId: string;
  profitCenterId: string;
  businessUnitId: string;

  value: number;
  interest: number;
  penalty: number;

  issueDate: string;
  dueDate: string;

  notes: string;

  installmentCount: number;

  /** Contrato: uma conta por mês com o valor mensal (bloqueia o parcelamento) */
  isContract: boolean;
  contractMonths: number;
}

export interface ReceivableReceiptData {
  bankAccountId: string;
  receiptDate: string;
  receivedValue: number;
  receiptNotes: string;
  /** Valor menor que o total: true = restante fica em aberto; false = quita com desconto */
  keepRestOpen: boolean;
}
