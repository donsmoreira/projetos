import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Search } from "lucide-react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import SearchSelect from "../../components/SearchSelect/SearchSelect";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { usePermissions } from "../../hooks/useCompany";
import {
  listAppointmentsToRegister,
  listPatients,
  listProfessionals,
  listSessions
} from "../../services/psychologyService";
import type { Appointment } from "../../types/appointment";
import type { Patient } from "../../types/psychology";
import { formatDateBR, todayISO } from "../../utils/entryBatch";
import { addDays, fromISO, toISO } from "../Agenda/agendaUtils";

import SessionForm from "./components/SessionForm";
import SessionsTable from "./components/SessionsTable";
import SettleCharge from "./components/SettleCharge";
import { useGuardedClose } from "./useGuardedClose";
import { useLoad } from "./useLoad";

import "../Suppliers/Suppliers.css";
import "./Psychology.css";

/** PSICOLOGIA → Sessões: finaliza o que está na Agenda e mostra o que já foi registrado */
function TherapySessions() {
  const permissions = usePermissions("psicologia");
  const canSettle = usePermissions("contas_receber").canSettle;

  const [search, setSearch] = useState("");
  const [psychologist, setPsychologist] = useState("");
  const [start, setStart] = useState(() => toISO(addDays(fromISO(todayISO()), -30)));
  const [end, setEnd] = useState(todayISO);

  // Os filtros só valem depois de clicar em Buscar
  const filters = useAppliedFilters({ search, psychologist, start, end });
  const { start: from, end: to } = filters.applied;

  const { data, loading, error, reload } = useLoad(useCallback(async () => {
    const [patients, professionals, appointments, sessions] = await Promise.all([
      listPatients(),
      listProfessionals(),
      listAppointmentsToRegister(from, to),
      listSessions({ start: from, end: to })
    ]);

    return { patients, professionals, appointments, sessions };
  }, [from, to]));

  // Janela de finalizar: com agendamento, ou sem (escolhe o paciente)
  const [registering, setRegistering] = useState<{ patient: Patient | null; appointment: Appointment | null } | null>(null);
  const [settling, setSettling] = useState<string | null>(null);

  const view = useMemo(() => {
    const { search, psychologist } = filters.applied;
    const term = search.trim().toLowerCase();
    const patients = (data?.patients ?? []).filter(item =>
      (!psychologist || item.psychologist_id === psychologist)
      && (!term || (item.clients?.name ?? "").toLowerCase().includes(term))
    );
    const byId = new Set(patients.map(item => item.id));
    const byClient = new Map(patients.map(item => [item.client_id, item]));

    return {
      waiting: (data?.appointments ?? []).flatMap(appointment => {
        const patient = byClient.get(appointment.client_id ?? "");
        return patient ? [{ appointment, patient }] : [];
      }),
      sessions: (data?.sessions ?? []).filter(item => byId.has(item.patient_id))
    };
  }, [data, filters.applied]);

  const today = todayISO();
  const close = () => setRegistering(null);
  const { setDirty, guardedClose } = useGuardedClose(close);

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>Sessões</h2>
          <p>Finalize os atendimentos da Agenda e consulte as sessões registradas.</p>
        </div>

        {permissions.canCreate && (
          <button
            type="button"
            className="suppliers-new-button"
            onClick={() => setRegistering({ patient: null, appointment: null })}
            disabled={!data}
          >
            Registrar sessão
          </button>
        )}
      </section>

      <section className="suppliers-content">
        <form
          className="list-filters"
          onSubmit={event => {
            event.preventDefault();
            filters.apply();
          }}
        >
          <div className="suppliers-search">
            <Search size={18} className="suppliers-search-icon" />
            <input
              type="search"
              placeholder="Pesquisar por paciente..."
              aria-label="Pesquisar sessões"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="sessions-psychologist">Psicólogo</label>
            <select id="sessions-psychologist" value={psychologist} onChange={event => setPsychologist(event.target.value)}>
              <option value="">Todos</option>
              {(data?.professionals ?? []).map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
            </select>
          </div>

          <div className="location-filter-field list-status-field psych-date-field">
            <label htmlFor="sessions-start">De</label>
            <input id="sessions-start" type="date" value={start} onChange={event => setStart(event.target.value)} required />
          </div>

          <div className="location-filter-field list-status-field psych-date-field">
            <label htmlFor="sessions-end">Até</label>
            <input id="sessions-end" type="date" min={start} value={end} onChange={event => setEnd(event.target.value)} required />
          </div>

          <FilterSearchButton pending={filters.pending} />
        </form>

        {loading && !data && <div className="suppliers-state">Carregando sessões...</div>}
        {error && <div className="suppliers-state suppliers-state-error">{error}</div>}
      </section>

      {data && !error && (
        <>
          <section className="suppliers-content">
            <div className="psych-section-head"><h3>Na Agenda, para finalizar ({view.waiting.length})</h3></div>

            {view.waiting.length === 0 ? (
              <div className="suppliers-state">Nenhum atendimento de paciente esperando neste período.</div>
            ) : (
              <div className="suppliers-table-wrapper">
                <table className="suppliers-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Paciente</th>
                      <th>Psicólogo</th>
                      <th className="suppliers-actions-column">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.waiting.map(({ appointment, patient }) => (
                      <tr key={appointment.id}>
                        <td>
                          {formatDateBR(appointment.appointment_date)} {appointment.all_day ? "" : appointment.start_time}
                        </td>
                        <td><Link className="psych-link" to={`/psicologia/pacientes/${patient.id}`}>{patient.clients?.name}</Link></td>
                        <td>{data.professionals.find(item => item.user_id === patient.psychologist_id)?.name ?? "—"}</td>
                        <td className="suppliers-actions">
                          {permissions.canCreate && appointment.appointment_date <= today && (
                            <button
                              type="button"
                              className="arc-button arc-button-primary"
                              onClick={() => setRegistering({ patient, appointment })}
                            >
                              Finalizar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="suppliers-content">
            <div className="psych-section-head"><h3>Sessões registradas ({view.sessions.length})</h3></div>

            {view.sessions.length === 0
              ? <div className="suppliers-state">Nenhuma sessão registrada neste período.</div>
              : <SessionsTable sessions={view.sessions} patients={data.patients} showPatient onChanged={reload} />}
          </section>
        </>
      )}

      {registering && data && (
        <Modal
          title={registering.appointment ? "Finalizar sessão" : "Registrar sessão"}
          subtitle={registering.appointment ? registering.patient?.clients?.name : "Sessão que não estava na Agenda."}
          onClose={guardedClose}
          width={720}
        >
          {!registering.appointment && (
            <div className="arc-form">
              <div className="arc-field">
                <span className="arc-field-label">Paciente</span>
                <SearchSelect
                  label="Paciente"
                  value={registering.patient?.id ?? ""}
                  options={data.patients
                    .filter(item => item.status !== "alta")
                    .map(item => ({ value: item.id, label: item.clients?.name ?? "" }))}
                  onChange={id => setRegistering({
                    patient: data.patients.find(item => item.id === id) ?? null,
                    appointment: null
                  })}
                  placeholder="Escolha o paciente"
                />
              </div>
            </div>
          )}

          {registering.patient && (
            <SessionForm
              key={registering.patient.id}
              patient={registering.patient}
              appointment={registering.appointment}
              onCancel={guardedClose}
              onDirtyChange={setDirty}
              onSaved={async receivableId => {
                close();
                if (receivableId && canSettle) setSettling(receivableId);
                await reload();
              }}
            />
          )}
        </Modal>
      )}

      {settling && <SettleCharge receivableId={settling} onClose={() => setSettling(null)} onReceived={reload} />}
    </div>
  );
}

export default TherapySessions;
