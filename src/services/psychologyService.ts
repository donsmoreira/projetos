import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { Appointment } from "../types/appointment";
import type {
  Charge,
  ChargeChoice,
  ChargeResult,
  FinancialRow,
  Patient,
  PatientFormData,
  PatientRecord,
  Professional,
  PsychReceipt,
  SessionFormData,
  SessionPackage,
  TherapySession
} from "../types/psychology";

const PATIENT_SELECT = "*, clients (id, name, phone, active)";
const PAGE = 1000;

function check(error: { message: string } | null) {
  if (!error) return;

  if (/psych_patients_company_id_client_id_key/.test(error.message)) {
    throw new Error("Este cliente já está cadastrado como paciente.");
  }

  throw new Error(translateCompanyError(error.message));
}

/** O banco devolve no máximo 1000 linhas por vez: busca página por página. */
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    check(error);

    const list = (data ?? []) as T[];
    rows.push(...list);

    if (list.length < PAGE) return rows;
  }
}

/** Forma de pagamento no formato das funções do banco */
function toPayment(choice: ChargeChoice) {
  if (choice.unpaid) return { term: "em_aberto" };

  return {
    term: choice.paymentTerm,
    method: choice.paymentMethod,
    account_id: choice.paymentAccountId || null,
    card_machine_id: choice.cardMachineId || null,
    card_brand: choice.cardBrand || null,
    installments: choice.installments,
    first_due: choice.paymentMethod === "crediario" && choice.firstDueDate ? choice.firstDueDate : null
  };
}

/** À vista e cartão: o paciente já pagou, então o recibo já pode sair */
function chargeResult(receivableId: string, choice: ChargeChoice): ChargeResult {
  return { receivableId, next: choice.unpaid || choice.paymentMethod === "crediario" ? null : "recibo" };
}

/* ---------- Pacientes ---------- */

function toPatient(row: Patient): Patient {
  return { ...row, session_price: Number(row.session_price) };
}

export async function listPatients(): Promise<Patient[]> {
  const rows = await fetchAll<Patient>((from, to) =>
    supabase.from("psych_patients").select(PATIENT_SELECT).order("id").range(from, to)
  );

  return rows.map(toPatient).sort((a, b) => (a.clients?.name ?? "").localeCompare(b.clients?.name ?? "", "pt-BR"));
}

export async function getPatient(id: string): Promise<Patient | null> {
  const { data, error } = await supabase.from("psych_patients").select(PATIENT_SELECT).eq("id", id).maybeSingle();

  check(error);
  return data ? toPatient(data as unknown as Patient) : null;
}

export async function savePatient(id: string | null, form: PatientFormData): Promise<void> {
  const row = {
    psychologist_id: form.psychologistId,
    status: form.status,
    started_on: form.startedOn || null,
    billing_mode: form.billingMode,
    session_price: form.sessionPrice,
    session_minutes: form.sessionMinutes,
    management_account_id: form.managementAccountId || null,
    management_account_path: form.managementAccountId ? form.managementAccountPath : null,
    guardian_name: form.guardianName.trim() || null,
    guardian_phone: form.guardianPhone.trim() || null,
    emergency_contact: form.emergencyContact.trim() || null
  };

  const { error } = id
    ? await supabase.from("psych_patients").update(row).eq("id", id)
    : await supabase.from("psych_patients").insert({ ...row, client_id: form.clientId });

  check(error);
}

export async function deletePatient(id: string): Promise<void> {
  const { error } = await supabase.from("psych_patients").delete().eq("id", id);
  check(error);
}

/* ---------- Psicólogos ---------- */

export async function listProfessionals(): Promise<Professional[]> {
  const { data, error } = await supabase.rpc("psych_list_professionals");

  check(error);
  return (data ?? []) as Professional[];
}

export async function saveProfessional(userId: string, name: string, crp: string, document: string): Promise<void> {
  const { error } = await supabase.from("psych_professionals").upsert({
    user_id: userId,
    full_name: name.trim(),
    crp: crp.trim() || null,
    document: document.trim() || null
  });

  check(error);
}

/* ---------- Prontuário e anotações (sigilosos) ---------- */

const RECORD_FIELDS = ["complaint", "history", "medications", "hypothesis", "goals", "notes"] as const;

export async function getRecord(patientId: string): Promise<PatientRecord> {
  const { data, error } = await supabase
    .from("psych_records")
    .select(RECORD_FIELDS.join(", "))
    .eq("patient_id", patientId)
    .maybeSingle();

  check(error);

  const row = (data ?? {}) as Partial<Record<(typeof RECORD_FIELDS)[number], string | null>>;
  return Object.fromEntries(RECORD_FIELDS.map(field => [field, row[field] ?? ""])) as unknown as PatientRecord;
}

export async function saveRecord(patientId: string, record: PatientRecord): Promise<void> {
  const { error } = await supabase.from("psych_records").upsert({
    patient_id: patientId,
    ...Object.fromEntries(RECORD_FIELDS.map(field => [field, record[field].trim() || null]))
  });

  check(error);
}

export async function getSessionNote(sessionId: string): Promise<string> {
  const { data, error } = await supabase
    .from("psych_session_notes")
    .select("content")
    .eq("session_id", sessionId)
    .maybeSingle();

  check(error);
  return (data?.content as string | undefined) ?? "";
}

export async function saveSessionNote(session: TherapySession, content: string): Promise<void> {
  const { error } = await supabase.from("psych_session_notes").upsert({
    session_id: session.id,
    patient_id: session.patient_id,
    content: content.trim()
  });

  check(error);
}

/* ---------- Sessões ---------- */

function toSession(row: TherapySession): TherapySession {
  return { ...row, amount: Number(row.amount), start_time: String(row.start_time ?? "").slice(0, 5) };
}

export async function listSessions(
  filter: { patientId?: string; start?: string; end?: string; toCharge?: boolean }
): Promise<TherapySession[]> {
  const rows = await fetchAll<TherapySession>((from, to) => {
    let query = supabase.from("psych_sessions").select("*, receivables (status)");

    if (filter.patientId) query = query.eq("patient_id", filter.patientId);
    if (filter.start) query = query.gte("session_date", filter.start);
    if (filter.end) query = query.lte("session_date", filter.end);
    if (filter.toCharge) query = query.is("receivable_id", null).is("sale_item_id", null).in("billing", ["sessao", "mes"]).gt("amount", 0);

    return query
      .order("session_date", { ascending: false })
      .order("start_time", { ascending: false })
      .order("id")
      .range(from, to);
  });

  return rows.map(toSession);
}

/** Agendamentos do período (de um cliente, ou de todos) que ainda não viraram sessão registrada */
export async function listAppointmentsToRegister(start: string, end: string, clientId?: string): Promise<Appointment[]> {
  const [appointments, registered] = await Promise.all([
    fetchAll<Appointment>((from, to) => {
      const query = supabase
        .from("appointments")
        .select("*, clients (id, name, phone)")
        .gte("appointment_date", start)
        .lte("appointment_date", end)
        .in("status", ["agendado", "confirmado", "concluido"])
        .not("client_id", "is", null);

      return (clientId ? query.eq("client_id", clientId) : query)
        .order("appointment_date")
        .order("start_time")
        .order("id")
        .range(from, to);
    }),
    fetchAll<{ appointment_id: string }>((from, to) =>
      supabase
        .from("psych_sessions")
        .select("appointment_id, appointments!inner (appointment_date)")
        .gte("appointments.appointment_date", start)
        .lte("appointments.appointment_date", end)
        .order("id")
        .range(from, to)
    )
  ]);

  const done = new Set(registered.map(row => row.appointment_id));

  return appointments
    .filter(item => !done.has(item.id))
    .map(item => ({ ...item, start_time: item.start_time.slice(0, 5), end_time: item.end_time.slice(0, 5) }));
}

/** Registra a sessão, a anotação, a agenda e a cobrança juntos (ou nada). */
export async function saveSession(
  patientId: string,
  appointmentId: string | null,
  form: SessionFormData,
  /** A Agenda já criou a conta deste atendimento */
  hasReceivable: boolean
): Promise<ChargeResult | null> {
  const { data, error } = await supabase.rpc("psych_save_session", {
    p_patient_id: patientId,
    p_appointment_id: appointmentId,
    p_date: form.date,
    p_start: form.startTime || null,
    p_minutes: form.minutes || null,
    p_attendance: form.attendance,
    p_modality: form.modality,
    p_billing: form.billing,
    p_amount: form.amount,
    p_package_id: form.billing === "pacote" ? form.packageId || null : null,
    p_payment: form.billing === "sessao" && !hasReceivable ? toPayment(form.payment) : null,
    p_note: form.note.trim() || null
  });

  check(error);

  if (form.billing !== "sessao") return null;

  // A sessão já está salva: se esta consulta falhar, só não oferece o recibo
  const { data: row } = await supabase.from("psych_sessions").select("receivable_id").eq("id", data).maybeSingle();
  if (!row?.receivable_id) return null;

  const receivableId = row.receivable_id as string;
  return hasReceivable ? { receivableId, next: "receber" } : chargeResult(receivableId, form.payment);
}

export async function deleteSession(id: string): Promise<void> {
  const { error } = await supabase.rpc("psych_delete_session", { p_session_id: id });
  check(error);
}

/* ---------- Pacotes ---------- */

export async function listPackages(patientId: string): Promise<SessionPackage[]> {
  const { data, error } = await supabase
    .from("psych_packages")
    .select("*, psych_sessions (count)")
    .eq("patient_id", patientId)
    .order("created_at");

  check(error);

  return (data ?? []).map(row => ({
    ...row,
    amount: Number(row.amount),
    sessions_used: Number(row.psych_sessions?.[0]?.count ?? 0)
  })) as SessionPackage[];
}

export async function sellPackage(
  patientId: string,
  sessions: number,
  amount: number,
  payment: ChargeChoice
): Promise<ChargeResult | null> {
  const { data, error } = await supabase.rpc("psych_sell_package", {
    p_patient_id: patientId,
    p_sessions: sessions,
    p_amount: amount,
    p_payment: toPayment(payment)
  });

  check(error);

  // O pacote já está salvo: se esta consulta falhar, só não oferece o recibo
  const { data: row } = await supabase.from("psych_packages").select("receivable_id").eq("id", data).maybeSingle();
  return row?.receivable_id ? chargeResult(row.receivable_id as string, payment) : null;
}

export async function deletePackage(id: string): Promise<void> {
  const { error } = await supabase.rpc("psych_delete_package", { p_package_id: id });
  check(error);
}

/* ---------- Cobrança e recibo ---------- */

export async function listCharges(patientId?: string): Promise<Charge[]> {
  const rows = await fetchAll<Charge>((from, to) =>
    supabase
      .rpc("psych_list_charges", { p_patient_id: patientId ?? null })
      .order("due_date", { ascending: false })
      .order("receivable_id")
      .range(from, to)
  );

  return rows.map(row => ({
    ...row,
    total: Number(row.total),
    receipt_amount: row.receipt_amount === null ? null : Number(row.receipt_amount),
    card_fee: row.card_fee === null ? null : Number(row.card_fee),
    received_value: row.received_value === null ? null : Number(row.received_value)
  }));
}

/** Valores de cada paciente: cobrado e recebido no período; o resto é a posição de hoje */
export async function getFinancialReport(start: string, end: string): Promise<FinancialRow[]> {
  const rows = await fetchAll<FinancialRow>((from, to) =>
    supabase.rpc("psych_financial_report", { p_start: start, p_end: end }).order("patient_id").range(from, to)
  );

  return rows.map(row => ({
    patient_id: row.patient_id,
    charged: Number(row.charged),
    paid: Number(row.paid),
    open_amount: Number(row.open_amount),
    overdue: Number(row.overdue),
    renegotiated: Number(row.renegotiated),
    to_charge: Number(row.to_charge)
  }));
}

/** Junta as sessões escolhidas em uma cobrança só. */
export async function chargeSessions(patientId: string, sessionIds: string[], payment: ChargeChoice): Promise<ChargeResult> {
  const { data, error } = await supabase.rpc("psych_charge_sessions", {
    p_patient_id: patientId,
    p_session_ids: sessionIds,
    p_payment: toPayment(payment)
  });

  check(error);
  return chargeResult(data as string, payment);
}

export async function cancelCharge(receivableId: string): Promise<void> {
  const { error } = await supabase.rpc("psych_cancel_charge", { p_receivable_id: receivableId });
  check(error);
}

/** Dados do recibo; o número é dado na primeira vez e não muda. */
export async function issueReceipt(receivableId: string): Promise<PsychReceipt> {
  const { data, error } = await supabase.rpc("psych_issue_receipt", { p_receivable_id: receivableId });

  check(error);
  return data as PsychReceipt;
}
