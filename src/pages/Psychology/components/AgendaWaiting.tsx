import { Link } from "react-router-dom";

import { usePermissions } from "../../../hooks/useCompany";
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
};

/** Consultas marcadas na Agenda, para puxar e finalizar. */
function AgendaWaiting({ rows, professionals, showPatient = false, onFinish, onRegisterPatient }: AgendaWaitingProps) {
  const permissions = usePermissions("psicologia");
  const today = todayISO();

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
