import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { RefreshCw, Search } from "lucide-react";

import { listMasterClients } from "../../services/masterService";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import type { MasterClient } from "../../types/plan";
import { formatDocument } from "../../utils/document";

import "../Settings/Settings.css";
import "./Master.css";

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString("pt-BR") : "—";
}

/** Painel Master → Clientes: todos os IDs EMPRESA do sistema */
function MasterClients() {
  const [clients, setClients] = useState<MasterClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage("");
      setClients(await listMasterClients());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os clientes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // A pesquisa só vale depois de clicar em Buscar
  const searchFilters = useAppliedFilters(search);

  const visible = useMemo(() => {
    const term = searchFilters.applied.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    if (!term) return clients;
    return clients.filter(client =>
      String(client.group_id) === term ||
      client.group_name.toLowerCase().includes(term) ||
      client.companies.some(company =>
        company.name.toLowerCase().includes(term) ||
        (company.trade_name ?? "").toLowerCase().includes(term) ||
        (digits.length >= 3 && (company.document ?? "").includes(digits))
      )
    );
  }, [clients, searchFilters.applied]);

  return (
    <div className="settings-page master-page">
      <header className="settings-header">
        <div>
          <h2>Clientes</h2>
          <p>Todos os clientes (ID EMPRESA) do sistema, com plano, situação, empresas e usuários.</p>
        </div>
        <button type="button" className="settings-button settings-button-secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Atualizar
        </button>
      </header>

      <section className="settings-card">
        <form
          className="filter-search-row"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <div className="master-search">
            <Search size={15} />
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Pesquisar por ID, nome ou CNPJ" />
          </div>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {errorMessage && <div className="settings-message settings-message-error">{errorMessage}</div>}

        {loading ? (
          <small className="cert-muted">Carregando...</small>
        ) : (
          <div className="settings-table-wrapper">
            <table className="settings-table master-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Cliente e empresas</th>
                  <th>Plano</th>
                  <th>Situação</th>
                  <th>Usuários</th>
                  <th>Última atividade</th>
                  <th>Desde</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map(client => (
                  <tr key={client.group_id}>
                    <td><strong>{client.group_id}</strong></td>
                    <td>
                      <strong>{client.group_name}</strong>
                      {client.companies.map(company => (
                        <small key={company.id}>
                          {company.code ?? "—"}. {company.trade_name || company.name}
                          {company.document ? ` · ${formatDocument(company.document)}` : ""}
                        </small>
                      ))}
                    </td>
                    <td>
                      <span className="master-tag is-plan">{client.plan_name ?? "Sem plano"}</span>
                      {Object.keys(client.module_overrides ?? {}).length > 0 && (
                        <small>{Object.keys(client.module_overrides).length} exceção(ões)</small>
                      )}
                    </td>
                    <td><span className={`master-tag is-${client.status}`}>{client.status === "ativo" ? "Ativo" : "Suspenso"}</span></td>
                    <td>{client.users_count}</td>
                    <td>{formatDate(client.last_activity)}</td>
                    <td>{formatDate(client.created_at)}</td>
                    <td>
                      <Link className="master-link" to={`/master/clientes/${client.group_id}`}>Abrir</Link>
                    </td>
                  </tr>
                ))}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={8}>Nenhum cliente encontrado.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default MasterClients;
