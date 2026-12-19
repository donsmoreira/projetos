export type PayableStatus =
  | "pendente"
  | "pago"
  | "renegociada";

export type PayablePaymentMethod =
  | "banco"
  | "caixa"
  // Contas a pagar não são pagas com cartão (compras no cartão ficam em Cartões)
  | null;

export interface PayableSupplier {
  id: string;
  name: string;
}

export interface PayableBankAccount {
  id: string;
  name: string;
  bank: string | null;
  account_type?: "banco" | "caixa";
}

export interface EntryManagementAccount {
  id: string;
  name: string;
  parent_id: string | null;
  type: "receita" | "despesa";
}

export interface Payable {
  id: string;
  user_id: string;

  supplier_id: string;
  description: string;
  /** Nº do documento (boleto, nota fiscal, recibo) */
  document_number?: string | null;
  /** A dívida é paga por boleto */
  is_boleto?: boolean;
  category: string | null;
  management_account_id: string | null;
  /** Centro de custos (opcional) */
  cost_center_id?: string | null;
  /** Unidade de negócios (opcional) */
  business_unit_id?: string | null;

  original_value: number;
  interest: number;
  penalty: number;

  issue_date: string;
  due_date: string;

  notes: string | null;

  status: PayableStatus;

  payment_method: PayablePaymentMethod;
  payment_date: string | null;
  paid_value: number | null;
  payment_notes: string | null;

  bank_account_id: string | null;
  bank_transaction_id: string | null;

  card_id: string | null;
  card_transaction_id: string | null;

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
  /** Entrada de uma renegociação (já nasce paga) */
  down_payment?: boolean;
  /** Conta de contrato (uma por mês) */
  contract?: boolean;

  suppliers: PayableSupplier | null;
  bank_accounts: PayableBankAccount | null;
  management_accounts: EntryManagementAccount | null;

  created_at?: string;
  updated_at?: string;
}

export interface PayableFormData {
  supplierId: string;
  description: string;
  documentNumber: string;
  isBoleto: boolean;
  /** Caminho da conta gerencial, guardado como texto (ex.: "DESPESAS › INTERNET") */
  category: string;
  managementAccountId: string;
  costCenterId: string;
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

export interface PayablePaymentData {
  bankAccountId: string;
  paymentDate: string;
  paidValue: number;
  paymentNotes: string;
  /** Valor menor que o total: true = restante fica em aberto; false = quita com desconto */
  keepRestOpen: boolean;
}