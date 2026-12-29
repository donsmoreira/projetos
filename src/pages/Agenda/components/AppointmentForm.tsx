import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";

import { AlertTriangle, Check, CheckCheck, Plus, Trash2, UserX, X } from "lucide-react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import {
  createAppointment,
  deleteAppointment,
  findConflicts,
  setAppointmentStatus,
  updateAppointment
} from "../../../services/appointmentsService";

import type { Client } from "../../../types/client";
import type { Patient } from "../../../types/psychology";
import type {
  Appointment,
  AppointmentFormData,
  AppointmentStatus
} from "../../../types/appointment";
import {
  APPOINTMENT_COLORS,
  APPOINTMENT_STATUS_LABELS,
  DEFAULT_APPOINTMENT_COLOR
} from "../../../types/appointment";
import { minutes, timeFrom } from "../agendaUtils";
import { appConfirm } from "../../../components/Dialog/dialog";

export type Member = { userId: string; name: string };

type AppointmentFormProps = {
  appointment: Appointment | null;
  /** Para um novo: data e hora sugeridas (clique no calendário) */
  initialDate: string;
  initialTime: string;
  defaultResponsibleId: string;
  clients: Client[];
  /** Vazio para quem não vê a Psicologia */
  patients: Patient[];
  /** Empresa com o módulo Psicologia */
  hasPsychology: boolean;
  /** Pode registrar sessões: a consulta é finalizada em Psicologia > Sessões */
  canFinishSession: boolean;
  members: Member[];
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
  /** Concluir: a tela de cima decide se oferece criar a conta a receber */
  onComplete: (appointment: Appointment) => void;
};

function formFrom(
  appointment: Appointment | null,
  date: string,
  time: string,
  responsibleId: string
): AppointmentFormData {
  if (appointment) {
    return {
      clientId: appointment.client_id ?? "",
      title: appointment.title,
      date: appointment.appointment_date,
      startTime: appointment.all_day ? "09:00" : appointment.start_time,
      endTime: appointment.all_day ? "10:00" : appointment.end_time,
      allDay: appointment.all_day,
      isConsultation: appointment.is_consultation,
      amount: appointment.amount ?? 0,
      color: appointment.color,
      responsibleId: appointment.responsible_id ?? "",
      status: appointment.status,
      notes: appointment.notes ?? ""
    };
  }

  return {
    clientId: "",
    title: "",
    date,
    startTime: time,
    endTime: timeFrom(minutes(time) + 60),
    allDay: false,
    isConsultation: false,
    amount: 0,
    color: DEFAULT_APPOINTMENT_COLOR,
    responsibleId,
    status: "agendado",
    notes: ""
  };
}

/** Novo agendamento ou edição, com aviso de horário ocupado do responsável. */
function AppointmentForm({
  appointment,
  initialDate,
  initialTime,
  defaultResponsibleId,
  clients,
  patients,
  hasPsychology,
  canFinishSession,
  members,
  canCreate,
  canUpdate,
  canDelete,
  onCancel,
  onSaved,
  onComplete
}: AppointmentFormProps) {
  const [form, setForm] = useState<AppointmentFormData>(() =>
    formFrom(appointment, initialDate, initialTime, defaultResponsibleId)
  );
  const [conflicts, setConflicts] = useState<Appointment[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Concluído: só consulta (ou excluir); nunca é alterado nem movido
  const isCompleted = appointment?.status === "concluido";
  // Cor fora das sugestões (escolhida no seletor completo)
  const isCustomColor = !APPOINTMENT_COLORS.some(option => option.value === form.color.toLowerCase());
  const editable = appointment ? canUpdate && !isCompleted : canCreate;

  const options = clients.filter(client => client.active !== false || client.id === form.clientId);
  const patientOf = (clientId: string) => patients.find(item => item.client_id === clientId);
  const finishInPsychology = canFinishSession && Boolean(appointment?.client_id)
    && (Boolean(appointment?.is_consultation) || Boolean(patientOf(appointment?.client_id ?? "")));

  function update<K extends keyof AppointmentFormData>(field: K, value: AppointmentFormData[K]) {
    setConflicts(null);
    setErrorMessage("");
    setForm(current => ({ ...current, [field]: value }));
  }

  /** Consulta: assunto neutro (vai para o Google Agenda) e, num horário novo, o psicólogo e a duração do paciente */
  function setConsultation(isConsultation: boolean, clientId: string) {
    const patient = isConsultation ? patientOf(clientId) : undefined;

    setConflicts(null);
    setErrorMessage("");
    setForm(current => ({
      ...current,
      isConsultation,
      clientId,
      title: isConsultation && !current.title.trim() ? "Atendimento" : current.title,
      ...(patient && !appointment ? {
        responsibleId: members.some(member => member.userId === patient.psychologist_id)
          ? patient.psychologist_id
          : current.responsibleId,
        endTime: timeFrom(Math.min(minutes(current.startTime) + patient.session_minutes, 24 * 60 - 1))
      } : {})
    }));
  }

  function clientOption(client: Client) {
    return (
      <option key={client.id} value={client.id}>
        {client.name}{client.phone ? ` · ${client.phone}` : ""}
      </option>
    );
  }

  function nameOf(id: string | null) {
    return members.find(member => member.userId === id)?.name ?? "Sem responsável";
  }

  async function save(ignoreConflicts: boolean) {
    try {
      setSubmitting(true);
      setErrorMessage("");

      if (!ignoreConflicts && form.status !== "cancelado" && form.status !== "faltou") {
        const found = await findConflicts(form, appointment?.id);

        if (found.length > 0) {
          setConflicts(found);
          return;
        }
      }

      if (appointment) {
        await updateAppointment(appointment.id, form);
      } else {
        await createAppointment(form);
      }

      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o agendamento.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (form.isConsultation && !form.clientId) {
      setErrorMessage("Escolha o paciente da consulta.");
      return;
    }

    // Cliente é opcional; sem cliente, precisa pelo menos do assunto
    if (!form.clientId && !form.title.trim()) {
      setErrorMessage("Escolha o cliente ou informe o serviço / assunto.");
      return;
    }

    if (!form.date || (!form.allDay && (!form.startTime || !form.endTime))) {
      setErrorMessage("Informe a data e os horários.");
      return;
    }

    if (!form.allDay && minutes(form.endTime) <= minutes(form.startTime)) {
      setErrorMessage("O horário de término precisa ser depois do início.");
      return;
    }

    void save(false);
  }

  async function changeStatus(status: AppointmentStatus) {
    if (!appointment) {
      return;
    }

    if (status === "concluido") {
      onComplete(appointment);
      return;
    }

    try {
      setSubmitting(true);
      await setAppointmentStatus(appointment.id, status);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível mudar o status.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!appointment || !await appConfirm("Tem certeza que deseja excluir este agendamento?")) {
      return;
    }

    try {
      setSubmitting(true);
      await deleteAppointment(appointment.id);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível excluir.");
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      {isCompleted && (
        <div className="agenda-completed-note">
          <span className="agenda-status is-concluido">Concluído</span>
          Atendimento concluído: não pode ser movido nem alterado. Se precisar, exclua o agendamento.
        </div>
      )}

      {appointment && canUpdate && !isCompleted && (
        <div className="agenda-status-actions">
          <span className={`agenda-status is-${appointment.status}`}>
            {APPOINTMENT_STATUS_LABELS[appointment.status]}
          </span>

          {appointment.status === "agendado" && (
            <button type="button" className="arc-button arc-button-secondary" disabled={submitting} onClick={() => void changeStatus("confirmado")}>
              <Check size={14} /> Confirmar
            </button>
          )}

          {(appointment.status === "agendado" || appointment.status === "confirmado") && (
            <>
              {finishInPsychology ? (
                <Link className="arc-button arc-button-primary" to="/psicologia/sessoes">
                  <CheckCheck size={14} /> Finalizar em Sessões
                </Link>
              ) : (
                <button type="button" className="arc-button arc-button-primary" disabled={submitting} onClick={() => void changeStatus("concluido")}>
                  <CheckCheck size={14} /> Concluir
                </button>
              )}
              <button type="button" className="arc-button arc-button-secondary" disabled={submitting} onClick={() => void changeStatus("faltou")}>
                <UserX size={14} /> Faltou
              </button>
              <button type="button" className="arc-button arc-button-secondary" disabled={submitting} onClick={() => void changeStatus("cancelado")}>
                <X size={14} /> Cancelar horário
              </button>
            </>
          )}

          {(appointment.status === "cancelado" || appointment.status === "faltou") && (
            <button type="button" className="arc-button arc-button-secondary" disabled={submitting} onClick={() => void changeStatus("agendado")}>
              Voltar para agendado
            </button>
          )}
        </div>
      )}

      <fieldset disabled={!editable || submitting} className="agenda-fieldset">
        {hasPsychology && (
          <label className="agenda-all-day">
            <input
              type="checkbox"
              checked={form.isConsultation}
              onChange={event => setConsultation(event.target.checked, form.clientId)}
            />
            Consulta da Psicologia <small>(aparece em Psicologia &gt; Sessões para finalizar)</small>
          </label>
        )}

        <div className="arc-field">
          <label htmlFor="appointment-client">{form.isConsultation ? "Paciente" : "Cliente (opcional)"}</label>
          <select
            id="appointment-client"
            value={form.clientId}
            onChange={event => form.isConsultation
              ? setConsultation(true, event.target.value)
              : update("clientId", event.target.value)}
          >
            <option value="">{form.isConsultation ? "Escolha o paciente" : "Sem cliente"}</option>
            {form.isConsultation && patients.length > 0 ? (
              <>
                <optgroup label="Pacientes">{options.filter(client => patientOf(client.id)).map(clientOption)}</optgroup>
                <optgroup label="Outros clientes">{options.filter(client => !patientOf(client.id)).map(clientOption)}</optgroup>
              </>
            ) : options.map(clientOption)}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="appointment-title">Serviço / assunto</label>
          <input
            id="appointment-title"
            type="text"
            value={form.title}
            onChange={event => update("title", event.target.value)}
            maxLength={120}
            placeholder="Ex.: Consultoria, reunião, instalação..."
          />
        </div>

        <div className="arc-form-grid">
          <div className="arc-field">
            <label htmlFor="appointment-date">Data</label>
            <input
              id="appointment-date"
              type="date"
              value={form.date}
              onChange={event => update("date", event.target.value)}
              required
            />
          </div>

          <div className="arc-field">
            <label htmlFor="appointment-responsible">Responsável</label>
            <select
              id="appointment-responsible"
              value={form.responsibleId}
              onChange={event => update("responsibleId", event.target.value)}
            >
              <option value="">Sem responsável</option>
              {members.map(member => (
                <option key={member.userId} value={member.userId}>{member.name}</option>
              ))}
            </select>
          </div>

          <label className="agenda-all-day arc-field-full">
            <input
              type="checkbox"
              checked={form.allDay}
              onChange={event => update("allDay", event.target.checked)}
            />
            Dia inteiro <small>(sem horário; não conta como horário ocupado)</small>
          </label>

          {!form.allDay && (
            <>
              <div className="arc-field">
                <label htmlFor="appointment-start">Início</label>
                <input
                  id="appointment-start"
                  type="time"
                  value={form.startTime}
                  step={300}
                  onChange={event => {
                    const start = event.target.value;
                    const duration = minutes(form.endTime) - minutes(form.startTime);
                    setConflicts(null);
                    setErrorMessage("");
                    // Mantém a duração ao mudar o início
                    setForm(current => ({
                      ...current,
                      startTime: start,
                      endTime: start ? timeFrom(minutes(start) + (duration > 0 ? duration : 60)) : current.endTime
                    }));
                  }}
                  required
                />
              </div>

              <div className="arc-field">
                <label htmlFor="appointment-end">Término</label>
                <input
                  id="appointment-end"
                  type="time"
                  value={form.endTime}
                  step={300}
                  onChange={event => update("endTime", event.target.value)}
                  required
                />
              </div>
            </>
          )}

          <div className="arc-field">
            <label htmlFor="appointment-amount">Valor (opcional)</label>
            <CurrencyInput
              id="appointment-amount"
              value={form.amount}
              onChange={value => update("amount", value)}
            />
          </div>

          <div className="arc-field">
            <label htmlFor="appointment-status">Status</label>
            <select
              id="appointment-status"
              value={form.status}
              onChange={event => update("status", event.target.value as AppointmentStatus)}
            >
              {(Object.keys(APPOINTMENT_STATUS_LABELS) as AppointmentStatus[])
                .filter(status => status !== "concluido" || form.status === "concluido")
                .map(status => (
                  <option key={status} value={status}>{APPOINTMENT_STATUS_LABELS[status]}</option>
                ))}
            </select>
          </div>
        </div>

        <div className="arc-field">
          <span className="arc-field-label">Cor</span>
          <div className="agenda-colors" role="radiogroup" aria-label="Cor do agendamento">
            {APPOINTMENT_COLORS.map(option => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={form.color.toLowerCase() === option.value}
                aria-label={option.name}
                title={option.name}
                className={`agenda-color ${form.color.toLowerCase() === option.value ? "is-selected" : ""}`}
                style={{ background: option.value }}
                onClick={() => update("color", option.value)}
              />
            ))}

            {/* Qualquer cor: abre o seletor de cores do aparelho (RGB / hexadecimal) */}
            <label
              className={`agenda-color agenda-color-custom ${isCustomColor ? "is-selected" : ""}`}
              style={isCustomColor ? { background: form.color } : undefined}
              title="Escolher outra cor"
            >
              <input
                type="color"
                value={form.color}
                onChange={event => update("color", event.target.value.toLowerCase())}
                aria-label="Escolher outra cor"
              />
              {!isCustomColor && <Plus size={14} />}
            </label>
          </div>
        </div>

        <div className="arc-field">
          <label htmlFor="appointment-notes">Observações</label>
          <textarea
            id="appointment-notes"
            value={form.notes}
            onChange={event => update("notes", event.target.value)}
            rows={3}
          />
          {form.isConsultation && (
            <small className="arc-hint">
              Todos que usam a Agenda leem, e vai para o Google Agenda se estiver conectado. Não escreva nada clínico aqui.
            </small>
          )}
        </div>
      </fieldset>

      {appointment?.receivable_id && (
        <small className="arc-hint">Já tem conta a receber criada a partir deste atendimento.</small>
      )}

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      {conflicts ? (
        <div className="cash-confirm agenda-conflict" role="alertdialog">
          <strong>
            <AlertTriangle size={16} />
            {nameOf(form.responsibleId)} já tem horário neste período
          </strong>
          <ul>
            {conflicts.map(item => (
              <li key={item.id}>
                {item.start_time}–{item.end_time} · {item.clients?.name ?? item.title ?? "Sem cliente"}
                {item.clients && item.title ? ` · ${item.title}` : ""} ({APPOINTMENT_STATUS_LABELS[item.status]})
              </li>
            ))}
          </ul>
          <div className="cash-confirm-actions">
            <button type="button" className="arc-button arc-button-secondary" onClick={() => setConflicts(null)} disabled={submitting}>
              Voltar e mudar o horário
            </button>
            <button type="button" className="arc-button arc-button-primary" onClick={() => void save(true)} disabled={submitting}>
              {submitting ? "Salvando..." : "Agendar mesmo assim"}
            </button>
          </div>
        </div>
      ) : (
        <div className="arc-form-actions">
          {appointment && canDelete && (
            <button
              type="button"
              className="arc-button arc-button-secondary agenda-delete"
              onClick={() => void handleDelete()}
              disabled={submitting}
            >
              <Trash2 size={14} /> Excluir
            </button>
          )}

          <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
            {editable ? "Cancelar" : "Fechar"}
          </button>

          {editable && (
            <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
              {submitting ? "Salvando..." : appointment ? "Salvar alterações" : "Agendar"}
            </button>
          )}
        </div>
      )}
    </form>
  );
}

export default AppointmentForm;
