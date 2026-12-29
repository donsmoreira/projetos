import { useState } from "react";
import type { FormEvent } from "react";

import { appConfirm } from "../../../components/Dialog/dialog";
import { createAppointment, findConflicts } from "../../../services/appointmentsService";
import { DEFAULT_APPOINTMENT_COLOR } from "../../../types/appointment";
import type { AppointmentFormData } from "../../../types/appointment";
import type { Patient } from "../../../types/psychology";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { addDays, fromISO, minutes as toMinutes, timeFrom, toISO } from "../../Agenda/agendaUtils";

type ScheduleFormProps = {
  patient: Patient;
  onCancel: () => void;
  onSaved: (count: number) => Promise<void> | void;
};

/** Agenda a sessão, uma vez ou toda semana no mesmo horário. */
function ScheduleForm({ patient, onCancel, onSaved }: ScheduleFormProps) {
  const [date, setDate] = useState(todayISO());
  const [startTime, setStartTime] = useState("");
  const [duration, setDuration] = useState(patient.session_minutes);
  const [count, setCount] = useState(1);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const end = toMinutes(startTime) + duration;

    if (end >= 24 * 60) {
      setErrorMessage("A sessão precisa terminar antes da meia-noite.");
      return;
    }

    // Título neutro e sem observação: estes dados vão para o Google Agenda, se estiver conectado.
    // Sem valor: quem cobra é a Psicologia, ao finalizar a sessão.
    const forms: AppointmentFormData[] = Array.from({ length: count }, (_, week) => ({
      clientId: patient.client_id,
      title: "Atendimento",
      date: toISO(addDays(fromISO(date), week * 7)),
      startTime,
      endTime: timeFrom(end),
      allDay: false,
      isConsultation: true,
      amount: 0,
      color: DEFAULT_APPOINTMENT_COLOR,
      responsibleId: patient.psychologist_id,
      status: "agendado",
      notes: ""
    }));

    let created = 0;

    try {
      setSaving(true);
      setErrorMessage("");

      const conflicts = (await Promise.all(forms.map(form => findConflicts(form)))).flat();

      if (conflicts.length > 0) {
        const list = conflicts
          .map(item => `• ${formatDateBR(item.appointment_date)} ${item.start_time}–${item.end_time} ${item.clients?.name ?? item.title}`)
          .join("\n");
        const confirmed = await appConfirm(`O psicólogo já tem horário marcado:\n${list}\n\nAgendar mesmo assim?`, {
          title: "Horário ocupado",
          confirmLabel: "Agendar mesmo assim",
          tone: "warning"
        });

        if (!confirmed) return;
      }

      for (const form of forms) {
        await createAppointment(form);
        created += 1;
      }

      await onSaved(created);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível agendar.";
      setErrorMessage(created > 0
        ? `${message} ${created} de ${forms.length} sessões já foram agendadas: confira na Agenda antes de repetir.`
        : message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="schedule-date">Data da primeira sessão</label>
          <input id="schedule-date" type="date" value={date} onChange={event => setDate(event.target.value)} required />
        </div>

        <div className="arc-field">
          <label htmlFor="schedule-time">Início</label>
          <input id="schedule-time" type="time" value={startTime} onChange={event => setStartTime(event.target.value)} required />
        </div>

        <div className="arc-field">
          <label htmlFor="schedule-duration">Duração (minutos)</label>
          <input
            id="schedule-duration"
            type="number"
            min={5}
            max={600}
            value={duration || ""}
            onChange={event => setDuration(Number(event.target.value))}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="schedule-count">Repetir por quantas semanas</label>
          <input
            id="schedule-count"
            type="number"
            min={1}
            max={52}
            value={count || ""}
            onChange={event => setCount(Number(event.target.value))}
            required
          />
          <small className="arc-hint">1 = só esta sessão. Repete no mesmo dia da semana.</small>
        </div>
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Agendando..." : "Agendar"}
        </button>
      </div>
    </form>
  );
}

export default ScheduleForm;
