import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Search } from "lucide-react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { useAuth } from "../../contexts/AuthContext";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { listCharges, listPatients, listProfessionals, listSessions } from "../../services/psychologyService";
import type { Patient, TherapySession } from "../../types/psychology";
import { formatCurrency } from "../../utils/currency";
import { todayISO } from "../../utils/entryBatch";

import ChargeSessionsForm from "./components/ChargeSessionsForm";
import ChargesTable from "./components/ChargesTable";
import ProfessionalForm from "./components/ProfessionalForm";
import SettleCharge from "./components/SettleCharge";
import { useLoad } from "./useLoad";

import "../Suppliers/Suppliers.css";
import "./Psychology.css";

type ChargeStatus = "abertas" | "recebidas" | "todas";
type OpenGroup = { patient: Patient; sessions: TherapySession[] };

const loadPage = async () => {
  const [patients, professionals, sessions, charges] = await Promise.all([
    listPatients(),
    listProfessionals(),
    listSessions({ toCharge: true }),
    listCharges()
  ]);

  return { patients, professionals, sessions, charges };
};

/** PSICOLOGIA → Cobrança e recibos */
function PsychCharges() {
  const { user } = useAuth();
  const isAdmin = useCompany().permissions.isAdmin;
  const permissions = usePermissions("psicologia");
  const canSettle = usePermissions("contas_receber").canSettle;
  const { data, loading, error, reload } = useLoad(loadPage);

  const [search, setSearch] = useState("");
  // "AAAA-MM": sessões a cobrar até o fim deste mês
  const [month, setMonth] = useState(() => todayISO().slice(0, 7));
  const [status, setStatus] = useState<ChargeStatus>("abertas");
  const filters = useAppliedFilters({ search, month, status });

  const [charging, setCharging] = useState<OpenGroup | null>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [editingProfessional, setEditingProfessional] = useState(false);

  const view = useMemo(() => {
    const { search, month, status } = filters.applied;
    const term = search.trim().toLowerCase();
    const matches = (name?: string) => !term || (name ?? "").toLowerCase().includes(term);

    const groups = (data?.patients ?? [])
      .filter(patient => matches(patient.clients?.name))
      .map(patient => ({
        patient,
        sessions: (data?.sessions ?? []).filter(item =>
          item.patient_id === patient.id && (!month || item.session_date.slice(0, 7) <= month))
      }))
      .filter(group => group.sessions.length > 0);

    return {
      groups,
      charges: (data?.charges ?? []).filter(item =>
        matches(item.client_name)
        && (status === "todas" || (status === "recebidas" ? item.status === "recebido" : item.status === "pendente")))
    };
  }, [data, filters.applied]);

  // Cada psicólogo ajusta os seus dados; o administrador, os de todos
  const editable = (data?.professionals ?? []).filter(item => isAdmin || item.user_id === user?.id);
  const sum = (sessions: TherapySession[]) => sessions.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100;

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>Cobrança e recibos</h2>
          <p>Junte as sessões do mês em uma cobrança, receba e imprima o recibo (sem valor fiscal).</p>
        </div>

        {editable.length > 0 && (
          <button type="button" className="arc-button arc-button-secondary" onClick={() => setEditingProfessional(true)}>
            Dados do recibo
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
              aria-label="Pesquisar cobranças"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="location-filter-field list-status-field psych-date-field">
            <label htmlFor="charges-month">A cobrar até o mês</label>
            <input id="charges-month" type="month" value={month} onChange={event => setMonth(event.target.value)} />
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="charges-status">Cobranças</label>
            <select id="charges-status" value={status} onChange={event => setStatus(event.target.value as ChargeStatus)}>
              <option value="abertas">Em aberto</option>
              <option value="recebidas">Recebidas</option>
              <option value="todas">Todas</option>
            </select>
          </div>

          <FilterSearchButton pending={filters.pending} />
        </form>

        {loading && !data && <div className="suppliers-state">Carregando cobranças...</div>}
        {error && <div className="suppliers-state suppliers-state-error">{error}</div>}
      </section>

      {data && !error && (
        <>
          <section className="suppliers-content">
            <div className="psych-section-head"><h3>Sessões a cobrar</h3></div>

            {view.groups.length === 0 ? (
              <div className="suppliers-state">Nenhuma sessão a cobrar.</div>
            ) : (
              <div className="suppliers-table-wrapper">
                <table className="suppliers-table">
                  <thead>
                    <tr>
                      <th>Paciente</th>
                      <th>Sessões</th>
                      <th>Total</th>
                      <th className="suppliers-actions-column">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.groups.map(group => (
                      <tr key={group.patient.id}>
                        <td>
                          <Link className="psych-link" to={`/psicologia/pacientes/${group.patient.id}`}>
                            {group.patient.clients?.name}
                          </Link>
                        </td>
                        <td>{group.sessions.length}</td>
                        <td>{formatCurrency(sum(group.sessions))}</td>
                        <td className="suppliers-actions">
                          {permissions.canUpdate && (
                            <button type="button" className="arc-button arc-button-primary" onClick={() => setCharging(group)}>
                              Cobrar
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
            <div className="psych-section-head"><h3>Cobranças</h3></div>

            {view.charges.length === 0
              ? <div className="suppliers-state">Nenhuma cobrança encontrada.</div>
              : <ChargesTable charges={view.charges} showPatient onChanged={reload} />}
          </section>
        </>
      )}

      {charging && (
        <Modal
          title="Cobrar sessões"
          subtitle={charging.patient.clients?.name}
          onClose={() => setCharging(null)}
          width={560}
        >
          <ChargeSessionsForm
            patientId={charging.patient.id}
            sessions={charging.sessions}
            onCancel={() => setCharging(null)}
            onSaved={async receivableId => {
              setCharging(null);
              if (canSettle) setSettling(receivableId);
              await reload();
            }}
          />
        </Modal>
      )}

      {editingProfessional && editable.length > 0 && (
        <Modal
          title="Dados do recibo"
          subtitle="Saem na assinatura do recibo."
          onClose={() => setEditingProfessional(false)}
          width={560}
        >
          <ProfessionalForm
            professionals={editable}
            onCancel={() => setEditingProfessional(false)}
            onSaved={async () => {
              setEditingProfessional(false);
              await reload();
            }}
          />
        </Modal>
      )}

      {settling && <SettleCharge receivableId={settling} onClose={() => setSettling(null)} onReceived={reload} />}
    </div>
  );
}

export default PsychCharges;
