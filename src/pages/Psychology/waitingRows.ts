import type { Appointment } from "../../types/appointment";
import type { Patient } from "../../types/psychology";

import type { WaitingRow } from "./components/AgendaWaiting";

/**
 * Consultas da Agenda que são da Psicologia: as de pacientes e as marcadas como
 * "Consulta da Psicologia" de clientes ainda não cadastrados como pacientes.
 */
export function waitingRows(
  appointments: Appointment[],
  patients: Patient[],
  filter: { psychologist: string; search?: string }
): WaitingRow[] {
  const term = (filter.search ?? "").trim().toLowerCase();
  const byClient = new Map(patients.map(item => [item.client_id, item]));

  return appointments.flatMap((appointment): WaitingRow[] => {
    const patient = byClient.get(appointment.client_id ?? "") ?? null;
    if (!patient && !appointment.is_consultation) return [];

    const psychologist = patient ? patient.psychologist_id : appointment.responsible_id;
    const name = (patient ? patient.clients?.name : appointment.clients?.name) ?? "";

    return (!filter.psychologist || psychologist === filter.psychologist) && (!term || name.toLowerCase().includes(term))
      ? [{ appointment, patient }]
      : [];
  });
}
