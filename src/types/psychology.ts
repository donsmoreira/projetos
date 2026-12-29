import type { ReceivableStatus } from "./receivable";
import type { InvoicePaymentMethod, PaymentChoice } from "./serviceInvoice";

export type PatientStatus = "ativo" | "pausado" | "alta";
export type BillingMode = "sessao" | "mes" | "pacote";
export type SessionBilling = BillingMode | "sem_cobranca";
export type Attendance = "realizada" | "falta";
export type Modality = "presencial" | "online";

export const PATIENT_STATUS_LABELS: Record<PatientStatus, string> = {
  ativo: "Em atendimento",
  pausado: "Pausado",
  alta: "Alta"
};

export const BILLING_MODE_LABELS: Record<BillingMode, string> = {
  sessao: "Por sessão",
  mes: "Por mês",
  pacote: "Pacote de sessões"
};

export const SESSION_BILLING_LABELS: Record<SessionBilling, string> = {
  sessao: "Cobrar esta sessão agora",
  mes: "Juntar na cobrança do mês",
  pacote: "Usar o pacote",
  sem_cobranca: "Não cobrar"
};

/** Paciente = cliente do cadastro + dados da agenda e da cobrança (nada clínico) */
export interface Patient {
  id: string;
  client_id: string;
  psychologist_id: string;
  status: PatientStatus;
  started_on: string | null;
  billing_mode: BillingMode;
  session_price: number;
  session_minutes: number;
  management_account_id: string | null;
  management_account_path: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  emergency_contact: string | null;
  clients: { id: string; name: string; phone: string | null; active: boolean } | null;
}

export interface PatientFormData {
  clientId: string;
  psychologistId: string;
  status: PatientStatus;
  startedOn: string;
  billingMode: BillingMode;
  sessionPrice: number;
  sessionMinutes: number;
  managementAccountId: string;
  managementAccountPath: string;
  guardianName: string;
  guardianPhone: string;
  emergencyContact: string;
}

/** Quem pode ser psicólogo responsável, com os dados que saem no recibo */
export interface Professional {
  user_id: string;
  name: string;
  crp: string | null;
  document: string | null;
}

export interface TherapySession {
  id: string;
  patient_id: string;
  appointment_id: string | null;
  session_date: string;
  /** "HH:MM" */
  start_time: string;
  minutes: number | null;
  attendance: Attendance;
  modality: Modality;
  billing: SessionBilling;
  amount: number;
  receivable_id: string | null;
  /** Situação da conta; null = sem conta, ou sem permissão no Contas a Receber */
  receivables: { status: ReceivableStatus } | null;
  /** Recebida pelo Caixa */
  sale_item_id: string | null;
  package_id: string | null;
}

export interface SessionFormData {
  date: string;
  startTime: string;
  minutes: number;
  attendance: Attendance;
  modality: Modality;
  billing: SessionBilling;
  amount: number;
  packageId: string;
  /** Usada quando a sessão é cobrada na hora */
  payment: ChargeChoice;
  /** Sigilosa: só o psicólogo responsável */
  note: string;
}

export interface SessionPackage {
  id: string;
  patient_id: string;
  sessions_total: number;
  sessions_used: number;
  amount: number;
  sold_on: string;
  receivable_id: string | null;
}

/** Prontuário: só o psicólogo responsável lê (o banco barra os outros) */
export interface PatientRecord {
  complaint: string;
  history: string;
  medications: string;
  hypothesis: string;
  goals: string;
  notes: string;
}

/** Forma de pagamento da Psicologia: a da NFS-e, mais "Ainda não pago" */
export interface ChargeChoice extends PaymentChoice {
  /** Fica em aberto, para receber depois no Caixa */
  unpaid: boolean;
}

/** Cobrança criada e o que oferecer em seguida */
export interface ChargeResult {
  receivableId: string;
  /** recibo = já foi paga; receber = conta que veio da Agenda; null = a prazo ou em aberto */
  next: "recibo" | "receber" | null;
}

export interface Charge {
  receivable_id: string;
  /** 1ª parcela (diferente nas outras parcelas e no restante de uma baixa parcial) */
  root_id: string;
  patient_id: string;
  client_name: string;
  description: string;
  due_date: string;
  total: number;
  status: ReceivableStatus;
  received_value: number | null;
  receipt_date: string | null;
  is_package: boolean;
  /** null = conta criada pela Agenda ou antes de existir a forma de pagamento */
  payment_method: InvoicePaymentMethod | null;
  installments: number | null;
  /** null = ainda não há recibo a emitir */
  receipt_amount: number | null;
  receipt_number: number | null;
  /** Recebida pelo Caixa: número da venda (receivable_id é o código da venda) */
  sale_number: number | null;
  /** Passou numa maquininha: a taxa dela (o valor da cobrança já está sem a taxa) */
  card_fee: number | null;
}

/** Valores de um paciente, do ponto de vista dele (igual aos recibos) */
export interface FinancialRow {
  patient_id: string;
  /** No período; cartão pelo valor cheio */
  charged: number;
  /** No período; cartão no dia em que o paciente pagou */
  paid: number;
  /** Hoje */
  open_amount: number;
  overdue: number;
  renegotiated: number;
  /** Sessões feitas que ainda não viraram cobrança */
  to_charge: number;
}

export interface PsychReceipt {
  number: number;
  issued_at: string;
  amount: number;
  received_on: string;
  /** null = recebida em outra conta ou sem forma de pagamento escolhida */
  payment_method: InvoicePaymentMethod | null;
  installment: number | null;
  installments: number | null;
  client_name: string;
  client_document: string | null;
  guardian_name: string | null;
  package_sessions: number | null;
  session_dates: string[];
  /** Parte do valor (o restante ficou em aberto ou foi pago em outro recibo) */
  partial: boolean;
  professional: { name: string; crp: string | null; document: string | null } | null;
}
