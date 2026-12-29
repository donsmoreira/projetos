import { useCallback, useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { useAuth } from "../../../contexts/AuthContext";
import { listPackages, saveSession } from "../../../services/psychologyService";
import type { Appointment } from "../../../types/appointment";
import { SESSION_BILLING_LABELS } from "../../../types/psychology";
import type { Attendance, Modality, Patient, SessionBilling, SessionFormData } from "../../../types/psychology";
import { formatCurrency } from "../../../utils/currency";
import { todayISO } from "../../../utils/entryBatch";
import { minutes as toMinutes } from "../../Agenda/agendaUtils";
import { useLoad } from "../useLoad";

type SessionFormProps = {
  patient: Patient;
  /** Agendamento que está sendo finalizado; null = sessão sem agendamento */
  appointment: Appointment | null;
  onCancel: () => void;
  /** Há anotação escrita e não salva (a janela pergunta antes de fechar) */
  onDirtyChange: (dirty: boolean) => void;
  /** Recebe a conta criada, quando a sessão é cobrada na hora */
  onSaved: (receivableId: string | null) => Promise<void> | void;
};

/** Finalizar a sessão: presença, anotação sigilosa e cobrança, tudo junto. */
function SessionForm({ patient, appointment, onCancel, onDirtyChange, onSaved }: SessionFormProps) {
  const { user } = useAuth();
  const isPsychologist = patient.psychologist_id === user?.id;
  // Concluído pela Agenda com a conta já criada: a sessão aproveita essa conta
  const hasReceivable = Boolean(appointment?.receivable_id);

  const packages = useLoad(useCallback(() => listPackages(patient.id), [patient.id]));
  const available = (packages.data ?? []).filter(item => item.sessions_used < item.sessions_total);

  const [form, setForm] = useState<SessionFormData>(() => {
    const timed = appointment && !appointment.all_day ? appointment : null;

    return {
      date: appointment?.appointment_date ?? todayISO(),
      startTime: timed?.start_time ?? "",
      minutes: timed ? toMinutes(timed.end_time) - toMinutes(timed.start_time) : patient.session_minutes,
      attendance: "realizada",
      modality: "presencial",
      billing: hasReceivable ? "sessao" : patient.billing_mode,
      amount: appointment?.amount || patient.session_price,
      packageId: "",
      dueDate: todayISO(),
      note: ""
    };
  });
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Sem escolha, usa o pacote mais antigo com saldo
  const packageId = form.packageId || available[0]?.id || "";

  function update(values: Partial<SessionFormData>) {
    setForm(current => ({ ...current, ...values }));
    setErrorMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (form.billing === "pacote" && !packageId) {
      setErrorMessage("Este paciente não tem pacote com saldo. Venda um pacote na página do paciente ou escolha outra cobrança.");
      return;
    }

    let receivableId: string | null;

    try {
      setSaving(true);
      receivableId = await saveSession(patient.id, appointment?.id ?? null, { ...form, packageId });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível registrar a sessão.");
      setSaving(false);
      return;
    }

    onDirtyChange(false);
    await onSaved(receivableId);
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="session-date">Data</label>
          <input
            id="session-date"
            type="date"
            max={todayISO()}
            value={form.date}
            onChange={event => update({ date: event.target.value })}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="session-time">Início</label>
          <input id="session-time" type="time" value={form.startTime} onChange={event => update({ startTime: event.target.value })} />
        </div>

        <div className="arc-field">
          <label htmlFor="session-minutes">Duração (minutos)</label>
          <input
            id="session-minutes"
            type="number"
            min={5}
            max={600}
            value={form.minutes || ""}
            onChange={event => update({ minutes: Number(event.target.value) })}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="session-modality">Atendimento</label>
          <select id="session-modality" value={form.modality} onChange={event => update({ modality: event.target.value as Modality })}>
            <option value="presencial">Presencial</option>
            <option value="online">Online</option>
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="session-attendance">Presença</label>
          <select
            id="session-attendance"
            value={form.attendance}
            onChange={event => {
              const attendance = event.target.value as Attendance;
              // Falta começa sem cobrança; quem cobra a falta escolhe abaixo
              update(hasReceivable
                ? { attendance }
                : { attendance, billing: attendance === "falta" ? "sem_cobranca" : patient.billing_mode });
            }}
          >
            <option value="realizada">Compareceu</option>
            <option value="falta">Faltou</option>
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="session-billing">Cobrança</label>
          <select
            id="session-billing"
            value={form.billing}
            disabled={hasReceivable}
            onChange={event => update({ billing: event.target.value as SessionBilling })}
          >
            {Object.entries(SESSION_BILLING_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>

        {hasReceivable && (
          <small className="arc-hint arc-field-full">
            A conta a receber deste atendimento já foi criada pela Agenda. Ela será usada, sem cobrar de novo.
          </small>
        )}

        {!hasReceivable && (form.billing === "sessao" || form.billing === "mes") && (
          <div className="arc-field">
            <label htmlFor="session-amount">Valor</label>
            <CurrencyInput id="session-amount" value={form.amount} onChange={amount => update({ amount })} required />
          </div>
        )}

        {!hasReceivable && form.billing === "sessao" && (
          <div className="arc-field">
            <label htmlFor="session-due">Vencimento</label>
            <input
              id="session-due"
              type="date"
              value={form.dueDate}
              onChange={event => update({ dueDate: event.target.value })}
              required
            />
          </div>
        )}

        {form.billing === "pacote" && (
          <div className="arc-field arc-field-full">
            <label htmlFor="session-package">Pacote</label>
            <select id="session-package" value={packageId} onChange={event => update({ packageId: event.target.value })}>
              {available.length === 0 && (
                <option value="">{packages.loading ? "Carregando..." : "Nenhum pacote com saldo"}</option>
              )}
              {available.map(item => (
                <option key={item.id} value={item.id}>
                  {`${item.sessions_total} sessões · ${formatCurrency(item.amount)} · restam ${item.sessions_total - item.sessions_used}`}
                </option>
              ))}
            </select>
            {packages.error && <small className="arc-hint">{packages.error}</small>}
          </div>
        )}

        {isPsychologist && (
          <div className="arc-field arc-field-full">
            <label htmlFor="session-note">Anotação da sessão <small>· opcional, só você lê</small></label>
            <textarea id="session-note" rows={6} value={form.note} onChange={event => {
              update({ note: event.target.value });
              onDirtyChange(event.target.value.trim() !== "");
            }} />
          </div>
        )}
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Salvando..." : "Finalizar sessão"}
        </button>
      </div>
    </form>
  );
}

export default SessionForm;
