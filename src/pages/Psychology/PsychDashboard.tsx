import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import {
  getFinancialReport,
  listAppointmentsToRegister,
  listPatients,
  listProfessionals,
  listSessions
} from "../../services/psychologyService";
import { formatCurrency } from "../../utils/currency";
import { formatDateBR, todayISO } from "../../utils/entryBatch";
import { addDays, fromISO, toISO } from "../Agenda/agendaUtils";

import { attendanceSummary, currentMonth, financialTotals } from "./reportUtils";
import { useLoad } from "./useLoad";
import { waitingRows } from "./waitingRows";

import "../Suppliers/Suppliers.css";
import "../CashBreaks/CashBreaks.css";
import "./Psychology.css";

const loadPage = async () => {
  const today = todayISO();
  const { start, end } = currentMonth();
  const [patients, professionals, appointments, sessions, financial] = await Promise.all([
    listPatients(),
    listProfessionals(),
    listAppointmentsToRegister(today, toISO(addDays(fromISO(today), 7))),
    listSessions({ start, end }),
    getFinancialReport(start, end)
  ]);

  return { patients, professionals, appointments, sessions, financial, today };
};

/** PSICOLOGIA → Painel: o mês e as próximas consultas. Nada do prontuário entra aqui. */
function PsychDashboard() {
  const { data, loading, error } = useLoad(loadPage);
  const [psychologist, setPsychologist] = useState("");
  const filters = useAppliedFilters(psychologist);

  const view = useMemo(() => {
    if (!data) return null;

    const patients = data.patients.filter(item => !filters.applied || item.psychologist_id === filters.applied);
    const ids = new Set(patients.map(item => item.id));

    return {
      active: patients.filter(item => item.status === "ativo").length,
      next: waitingRows(data.appointments, data.patients, { psychologist: filters.applied }),
      attendance: attendanceSummary(data.sessions.filter(item => ids.has(item.patient_id))),
      money: financialTotals(data.financial.filter(item => ids.has(item.patient_id)))
    };
  }, [data, filters.applied]);

  return (
    <div className="breaks-page">
      <section className="breaks-header">
        <div>
          <h2>Painel da Psicologia</h2>
          <p>Como está o mês e quem você atende nos próximos dias.</p>
        </div>
      </section>

      {data && data.professionals.length > 1 && (
        <form
          className="breaks-filters"
          onSubmit={event => {
            event.preventDefault();
            filters.apply();
          }}
        >
          <label>
            Psicólogo
            <select value={psychologist} onChange={event => setPsychologist(event.target.value)}>
              <option value="">Todos</option>
              {data.professionals.map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
            </select>
          </label>

          <FilterSearchButton pending={filters.pending} />
        </form>
      )}

      {error ? (
        <div className="breaks-state breaks-state-error">{error}</div>
      ) : loading || !view || !data ? (
        <div className="breaks-state">Carregando...</div>
      ) : (
        <>
          <div className="breaks-summary">
            <div>
              <span>Sessões no mês</span>
              <strong>{view.attendance.done}</strong>
              <small>{view.active} em atendimento</small>
            </div>
            <div>
              <span>Faltas no mês</span>
              <strong>{view.attendance.missed}</strong>
              <small>{view.attendance.missedRate} das sessões registradas</small>
            </div>
            <div>
              <span>Recebido no mês</span>
              <strong>{formatCurrency(view.money.paid)}</strong>
              <small>de pacientes</small>
            </div>
            <div>
              <span>A receber</span>
              <strong>{formatCurrency(view.money.open_amount)}</strong>
              <small className={view.money.overdue > 0 ? "is-expense" : ""}>
                {view.money.overdue > 0 ? `${formatCurrency(view.money.overdue)} vencido` : "nada vencido"}
              </small>
            </div>
          </div>

          {view.money.to_charge > 0 && (
            <div className="breaks-state">
              <span>
                Há {formatCurrency(view.money.to_charge)} em sessões feitas que ainda não foram cobradas.{" "}
                <Link className="psych-link" to="/psicologia/cobrancas">Ir para Cobrança e recibos</Link>
              </span>
            </div>
          )}

          <section className="suppliers-content">
            <div className="psych-section-head">
              <h3>Próximas consultas ({view.next.length})</h3>
              <Link className="psych-link" to="/psicologia/sessoes">Ver em Sessões</Link>
            </div>

            {view.next.length === 0 ? (
              <div className="suppliers-state">Nenhuma consulta marcada para hoje e os próximos 7 dias.</div>
            ) : (
              <div className="breaks-table-wrapper">
                <table className="breaks-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Horário</th>
                      <th>Paciente</th>
                      <th>Psicólogo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.next.map(({ appointment, patient }) => {
                      const psychologistId = patient ? patient.psychologist_id : appointment.responsible_id;

                      return (
                        <tr key={appointment.id}>
                          <td>{appointment.appointment_date === data.today ? "Hoje" : formatDateBR(appointment.appointment_date)}</td>
                          <td>{appointment.all_day ? "Dia inteiro" : `${appointment.start_time} às ${appointment.end_time}`}</td>
                          <td>
                            {patient
                              ? <Link className="psych-link" to={`/psicologia/pacientes/${patient.id}`}>{patient.clients?.name}</Link>
                              : <>{appointment.clients?.name}<small>Ainda não é paciente</small></>}
                          </td>
                          <td>{data.professionals.find(item => item.user_id === psychologistId)?.name ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default PsychDashboard;
