import { useState } from "react";
import { Link } from "react-router-dom";

import { Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../../components/Dialog/dialog";
import { usePermissions } from "../../../hooks/useCompany";
import { deleteAppointment } from "../../../services/appointmentsService";
import type { Appointment } from "../../../types/appointment";
import type { Patient, Professional } from "../../../types/psychology";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";

/** Horário da Agenda que ainda não virou sessão; sem paciente = cliente ainda não cadastrado na Psicologia */
export type WaitingRow = { appointment: Appointment; patient: Patient | null };

type AgendaWaitingProps = {
  rows: WaitingRow[];
  professionals: Professional[];
  showPatient?: boolean;
  onFinish: (row: WaitingRow) => void;
  onRegisterPatient?: (appointment: Appointment) => void;
  onDeleted: () => Promise<void> | void;
};

/** Consultas marcadas na Agenda, para puxar e finalizar (ou excluir). */
function AgendaWaiting({ rows, professionals, showPatient = false, onFinish, onRegisterPatient, onDeleted }: AgendaWaitingProps) {
  const permissions = usePermissions("psicologia");
  // Excluir aqui é excluir da Agenda: vale a permissão de lá
  const canDelete = usePermissions("agenda").canDelete;
  const today = todayISO();
  const [deleting, setDeleting] = useState(false);

  async function handleDelete({ appointment, patient }: WaitingRow) {
    const name = patient?.clients?.name ?? appointment.clients?.name;
    const when = formatDateBR(appointment.appointment_date) + (appointment.all_day ? "" : ` às ${appointment.start_time}`);
    const confirmed = await appConfirm(
      `Excluir o agendamento${name ? ` de ${name}` : ""}, ${when}? Ele some também da Agenda e não dá para desfazer.${
        appointment.receivable_id ? " A conta a receber criada por ele continua no Contas a Receber." : ""
      }`,
      { title: "Excluir agendamento", confirmLabel: "Excluir", tone: "danger" }
    );

    if (!confirmed) return;

    try {
      setDeleting(true);
      await deleteAppointment(appointment.id);
      await onDeleted();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir o agendamento.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="suppliers-table-wrapper">
      <table className="suppliers-table">
        <thead>
          <tr>
            <th>Data</th>
            {showPatient && <th>Paciente</th>}
            <th>Psicólogo</th>
            <th className="suppliers-actions-column">Ações</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const { appointment, patient } = row;
            const psychologist = patient ? patient.psychologist_id : appointment.responsible_id;

            return (
              <tr key={appointment.id}>
                <td>{formatDateBR(appointment.appointment_date)} {appointment.all_day ? "" : appointment.start_time}</td>
                {showPatient && (
                  <td>
                    {patient
                      ? <Link className="psych-link" to={`/psicologia/pacientes/${patient.id}`}>{patient.clients?.name}</Link>
                      : <>{appointment.clients?.name}<small className="psych-pay-method">Ainda não é paciente</small></>}
                  </td>
                )}
                <td>{professionals.find(item => item.user_id === psychologist)?.name ?? "—"}</td>
                <td className="suppliers-actions">
                  {!patient && permissions.canCreate && onRegisterPatient && (
                    <button type="button" className="arc-button arc-button-secondary" onClick={() => onRegisterPatient(appointment)}>
                      Cadastrar paciente
                    </button>
                  )}
                  {patient && permissions.canCreate && appointment.appointment_date <= today && (
                    <button type="button" className="arc-button arc-button-primary" onClick={() => onFinish(row)}>
                      Finalizar
                    </button>
                  )}
                  {patient && appointment.appointment_date > today && <span className="psych-badge">Marcada</span>}
                  {canDelete && (
                    <button
                      type="button"
                      className="suppliers-action-button suppliers-action-danger"
                      title="Excluir agendamento"
                      aria-label={`Excluir o agendamento de ${formatDateBR(appointment.appointment_date)}`}
                      disabled={deleting}
                      onClick={() => void handleDelete(row)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default AgendaWaiting;
