import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Pencil, Search, Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { usePermissions } from "../../hooks/useCompany";
import { deletePatient, listPatients, listProfessionals } from "../../services/psychologyService";
import { BILLING_MODE_LABELS, PATIENT_STATUS_LABELS } from "../../types/psychology";
import type { Patient, PatientStatus } from "../../types/psychology";
import { formatCurrency } from "../../utils/currency";

import PatientForm from "./components/PatientForm";
import { useLoad } from "./useLoad";

import "../Suppliers/Suppliers.css";
import "./Psychology.css";

const loadPage = async () => {
  const [patients, professionals] = await Promise.all([listPatients(), listProfessionals()]);
  return { patients, professionals };
};

/** PSICOLOGIA → Pacientes (o paciente é um cliente do cadastro) */
function Patients() {
  const permissions = usePermissions("psicologia");
  const { data, loading, error, reload } = useLoad(loadPage);

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PatientStatus | "todos">("ativo");
  const [psychologist, setPsychologist] = useState("");
  // null = janela fechada; "new" = cadastro novo
  const [editing, setEditing] = useState<Patient | "new" | null>(null);

  // Os filtros só valem depois de clicar em Buscar
  const filters = useAppliedFilters({ search, status, psychologist });

  const professionals = useMemo(() => data?.professionals ?? [], [data]);
  const nameOf = useCallback(
    (id: string) => professionals.find(item => item.user_id === id)?.name ?? "Sem acesso à tela",
    [professionals]
  );

  const visible = useMemo(() => {
    const { search, status, psychologist } = filters.applied;
    const term = search.trim().toLowerCase();

    return (data?.patients ?? []).filter(item =>
      (status === "todos" || item.status === status)
      && (!psychologist || item.psychologist_id === psychologist)
      && (!term || [item.clients?.name, item.clients?.phone, item.guardian_name]
        .some(field => (field ?? "").toLowerCase().includes(term)))
    );
  }, [data, filters.applied]);

  async function handleDelete(item: Patient) {
    const confirmed = await appConfirm(
      `Excluir o cadastro de paciente de "${item.clients?.name ?? ""}"? O cliente continua no cadastro de Clientes.`,
      { title: "Excluir", confirmLabel: "Sim", cancelLabel: "Não", tone: "danger" }
    );

    if (!confirmed) return;

    try {
      await deletePatient(item.id);
      await reload();
    } catch (reason) {
      await appAlert(reason instanceof Error ? reason.message : "Não foi possível excluir o paciente.");
    }
  }

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>Pacientes</h2>
          <p>Clientes em atendimento, com o psicólogo responsável e a forma de cobrança.</p>
        </div>

        {permissions.canCreate && (
          <button type="button" className="suppliers-new-button" onClick={() => setEditing("new")} disabled={!data}>
            Novo paciente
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
              placeholder="Pesquisar por nome, telefone ou responsável..."
              aria-label="Pesquisar pacientes"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="patients-psychologist">Psicólogo</label>
            <select id="patients-psychologist" value={psychologist} onChange={event => setPsychologist(event.target.value)}>
              <option value="">Todos</option>
              {professionals.map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
            </select>
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="patients-status">Situação</label>
            <select id="patients-status" value={status} onChange={event => setStatus(event.target.value as PatientStatus | "todos")}>
              {Object.entries(PATIENT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              <option value="todos">Todos</option>
            </select>
          </div>

          <FilterSearchButton pending={filters.pending} />
        </form>

        {loading && !data && <div className="suppliers-state">Carregando pacientes...</div>}
        {error && <div className="suppliers-state suppliers-state-error">{error}</div>}

        {data && !error && (visible.length === 0 ? (
          <div className="suppliers-empty">
            <h3>Nenhum paciente encontrado</h3>
            <p>Cadastre um paciente ou altere os filtros.</p>
          </div>
        ) : (
          <div className="suppliers-table-wrapper">
            <table className="suppliers-table">
              <thead>
                <tr>
                  <th>Paciente</th>
                  <th>Telefone</th>
                  <th>Psicólogo</th>
                  <th>Cobrança</th>
                  <th>Valor da sessão</th>
                  <th>Situação</th>
                  <th className="suppliers-actions-column">Ações</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(item => (
                  <tr key={item.id}>
                    <td><Link className="psych-link" to={`/psicologia/pacientes/${item.id}`}>{item.clients?.name}</Link></td>
                    <td>{item.clients?.phone || "—"}</td>
                    <td>{nameOf(item.psychologist_id)}</td>
                    <td>{BILLING_MODE_LABELS[item.billing_mode]}</td>
                    <td>{formatCurrency(item.session_price)}</td>
                    <td><span className="psych-badge">{PATIENT_STATUS_LABELS[item.status]}</span></td>
                    <td className="suppliers-actions">
                      {permissions.canUpdate && (
                        <button
                          type="button"
                          className="suppliers-action-button"
                          title={`Editar ${item.clients?.name}`}
                          aria-label={`Editar ${item.clients?.name}`}
                          onClick={() => setEditing(item)}
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                      {permissions.canDelete && (
                        <button
                          type="button"
                          className="suppliers-action-button suppliers-action-danger"
                          title={`Excluir ${item.clients?.name}`}
                          aria-label={`Excluir ${item.clients?.name}`}
                          onClick={() => void handleDelete(item)}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>

      {editing && data && (
        <Modal
          title={editing === "new" ? "Novo paciente" : "Editar paciente"}
          subtitle="O paciente é um cliente já cadastrado."
          onClose={() => setEditing(null)}
          width={760}
        >
          <PatientForm
            patient={editing === "new" ? null : editing}
            usedClientIds={data.patients.map(item => item.client_id)}
            professionals={professionals}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await reload();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export default Patients;
