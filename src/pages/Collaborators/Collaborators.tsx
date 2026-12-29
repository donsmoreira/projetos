import { useCallback, useEffect, useMemo, useState } from "react";

import { Ban, Pencil, RotateCcw, Search, Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { deleteCollaborator, listCollaborators, setCollaboratorActive } from "../../services/collaboratorsService";
import { confirmDelete } from "../../services/deleteGuard";
import type { Collaborator } from "../../types/collaborator";

import CollaboratorForm from "./components/CollaboratorForm";

import "../Suppliers/Suppliers.css";

type StatusFilter = "ativos" | "inativos" | "todos";
type RoleFilter = "todos" | "prestadores";

/** CADASTROS → Colaboradores (os prestadores de serviço têm a série da NFS-e) */
function Collaborators() {
  const { active } = useCompany();
  const company = active?.company;
  const permissions = usePermissions("colaboradores");

  const [items, setItems] = useState<Collaborator[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("ativos");
  const [role, setRole] = useState<RoleFilter>("todos");
  // null = janela fechada; "new" = cadastro novo
  const [editing, setEditing] = useState<Collaborator | "new" | null>(null);

  // Os filtros só valem depois de clicar em Buscar
  const filters = useAppliedFilters({ search, status, role });

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage("");
      setItems(await listCollaborators());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os colaboradores.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visible = useMemo(() => {
    const { search, status, role } = filters.applied;
    const term = search.trim().toLowerCase();

    return items.filter(item =>
      (status === "todos" || item.active === (status === "ativos"))
      && (role === "todos" || item.is_service_provider)
      && (!term || [item.name, item.document, item.job_title, item.phone, item.email, item.city]
        .some(field => (field ?? "").toLowerCase().includes(term)))
    );
  }, [items, filters.applied]);

  async function handleToggle(item: Collaborator) {
    const confirmed = await appConfirm(item.active
      ? `Inativar o colaborador "${item.name}"? Ele deixa de aparecer em notas novas, mas o histórico continua.`
      : `Reativar o colaborador "${item.name}"?`);

    if (!confirmed) return;

    try {
      await setCollaboratorActive(item.id, !item.active);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível alterar a situação do cadastro.");
    }
  }

  async function handleDelete(item: Collaborator) {
    if (!(await confirmDelete("collaborators", item.id, `Tem certeza que deseja excluir o colaborador "${item.name}"?`))) {
      return;
    }

    try {
      await deleteCollaborator(item.id);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir o colaborador.");
    }
  }

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>Colaboradores</h2>
          <p>Cadastre quem trabalha na empresa e quem presta serviço com nota (NFS-e).</p>
        </div>

        {permissions.canCreate && (
          <button type="button" className="suppliers-new-button" onClick={() => setEditing("new")}>
            Novo colaborador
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
              placeholder="Pesquisar por nome, documento, cargo, telefone ou e-mail..."
              aria-label="Pesquisar colaboradores"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="collaborators-role">Mostrar</label>
            <select id="collaborators-role" value={role} onChange={event => setRole(event.target.value as RoleFilter)}>
              <option value="todos">Todos</option>
              <option value="prestadores">Só prestadores</option>
            </select>
          </div>

          <div className="location-filter-field list-status-field">
            <label htmlFor="collaborators-status">Situação</label>
            <select id="collaborators-status" value={status} onChange={event => setStatus(event.target.value as StatusFilter)}>
              <option value="ativos">Ativos</option>
              <option value="inativos">Inativos</option>
              <option value="todos">Todos</option>
            </select>
          </div>

          <FilterSearchButton pending={filters.pending} />
        </form>

        {loading && <div className="suppliers-state">Carregando colaboradores...</div>}
        {!loading && errorMessage && <div className="suppliers-state suppliers-state-error">{errorMessage}</div>}

        {!loading && !errorMessage && (visible.length === 0 ? (
          <div className="suppliers-empty">
            <h3>Nenhum colaborador encontrado</h3>
            <p>Cadastre um colaborador ou altere os filtros.</p>
          </div>
        ) : (
          <div className="suppliers-table-wrapper">
            <table className="suppliers-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>CPF/CNPJ</th>
                  <th>Cargo</th>
                  <th>Telefone</th>
                  <th>Prestador de serviço</th>
                  <th className="suppliers-actions-column">Ações</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(item => (
                  <tr key={item.id} className={item.active ? "" : "is-inactive"}>
                    <td>
                      <strong>{item.name}</strong>
                      {!item.active && <span className="list-badge-inactive">Inativo</span>}
                    </td>
                    <td>{item.document || "—"}</td>
                    <td>{item.job_title || "—"}</td>
                    <td>{item.phone || "—"}</td>
                    <td>
                      {item.is_service_provider
                        ? `Série ${item.nfse_series} · ${item.nfse_environment === "producao" ? "Produção" : "Homologação"}`
                        : "—"}
                    </td>
                    <td className="suppliers-actions">
                      {permissions.canUpdate && (
                        <>
                          <button
                            type="button"
                            className="suppliers-action-button"
                            title={`Editar ${item.name}`}
                            aria-label={`Editar ${item.name}`}
                            onClick={() => setEditing(item)}
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            type="button"
                            className="suppliers-action-button"
                            title={`${item.active ? "Inativar" : "Reativar"} ${item.name}`}
                            aria-label={`${item.active ? "Inativar" : "Reativar"} ${item.name}`}
                            onClick={() => void handleToggle(item)}
                          >
                            {item.active ? <Ban size={16} /> : <RotateCcw size={16} />}
                          </button>
                        </>
                      )}
                      {permissions.canDelete && (
                        <button
                          type="button"
                          className="suppliers-action-button suppliers-action-danger"
                          title={`Excluir ${item.name}`}
                          aria-label={`Excluir ${item.name}`}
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

      {editing && company && (
        <Modal
          title={editing === "new" ? "Novo colaborador" : "Editar colaborador"}
          subtitle="Informe os dados do colaborador."
          onClose={() => setEditing(null)}
          width={760}
        >
          <CollaboratorForm
            collaborator={editing === "new" ? null : editing}
            company={company}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export default Collaborators;
