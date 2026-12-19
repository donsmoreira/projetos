import { useCallback, useEffect, useState } from "react";

import { History, RefreshCw, Search } from "lucide-react";

import { useCompany } from "../../hooks/useCompany";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import {
  AUDIT_MODULES,
  AUDIT_PAGE_SIZE,
  listAuditLogs,
  listAuditUsers
} from "../../services/auditLogService";
import type { AuditLog, AuditLogFilters } from "../../services/auditLogService";

import "./Settings.css";

function isoDaysAgo(days: number) {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000 - days * 86400000);
  return local.toISOString().slice(0, 10);
}

function formatWhen(value: string) {
  const date = new Date(value);
  return {
    day: date.toLocaleDateString("pt-BR"),
    time: date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  };
}

/** Configurações → Registro de atividades (só administradores) */
function ActivityLogSettings() {
  const { active } = useCompany();
  const isAdmin = active?.permissions.isAdmin === true;
  // Só a empresa aberta (a conta master enxerga todas, mas aqui é o registro desta empresa)
  const companyId = active?.company.id ?? "";

  const [filters, setFilters] = useState<AuditLogFilters>(() => ({
    from: isoDaysAgo(30),
    to: isoDaysAgo(0),
    userName: "",
    module: "",
    search: ""
  }));
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [users, setUsers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters(filters);
  const applied = searchFilters.applied;

  const load = useCallback(async (current: AuditLogFilters) => {
    try {
      setLoading(true);
      setErrorMessage("");
      const [data, names] = await Promise.all([
        listAuditLogs({ ...current, companyIds: companyId ? [companyId] : undefined }, 0),
        // quem aparece no filtro de usuário (atualiza junto)
        listAuditUsers().catch(() => null)
      ]);
      setLogs(data);
      setHasMore(data.length === AUDIT_PAGE_SIZE);
      if (names) setUsers(names);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar o registro.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  // Ao abrir e a cada Buscar
  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setTimeout(() => void load(applied), 0);
    return () => window.clearTimeout(timer);
  }, [applied, isAdmin, load]);

  async function loadMore() {
    try {
      setLoadingMore(true);
      const data = await listAuditLogs({ ...applied, companyIds: companyId ? [companyId] : undefined }, logs.length);
      setLogs(current => [...current, ...data]);
      setHasMore(data.length === AUDIT_PAGE_SIZE);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar mais.");
    } finally {
      setLoadingMore(false);
    }
  }

  function update<K extends keyof AuditLogFilters>(key: K, value: AuditLogFilters[K]) {
    setFilters(current => ({ ...current, [key]: value }));
  }

  if (!isAdmin) {
    return (
      <div className="settings-page">
        <header className="settings-header">
          <div>
            <h2>Registro de atividades</h2>
            <p>Só administradores da empresa veem o registro de atividades.</p>
          </div>
        </header>
      </div>
    );
  }

  return (
    <div className="settings-page activity-page">
      <header className="settings-header">
        <div>
          <h2>Registro de atividades</h2>
          <p>
            Tudo o que é feito no sistema, com quem fez e quando. O registro é gravado automaticamente e ninguém pode alterá-lo ou apagá-lo.
          </p>
        </div>
        <button
          type="button"
          className="settings-button settings-button-secondary"
          onClick={() => void load(applied)}
          disabled={loading}
        >
          <RefreshCw size={15} /> Atualizar
        </button>
      </header>

      <section className="settings-card">
        <form
          className="activity-filters"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <div className="settings-field">
            <label htmlFor="activity-from">De</label>
            <input id="activity-from" type="date" value={filters.from} onChange={event => update("from", event.target.value)} />
          </div>
          <div className="settings-field">
            <label htmlFor="activity-to">Até</label>
            <input id="activity-to" type="date" value={filters.to} onChange={event => update("to", event.target.value)} />
          </div>
          <div className="settings-field">
            <label htmlFor="activity-user">Usuário</label>
            <select id="activity-user" value={filters.userName} onChange={event => update("userName", event.target.value)}>
              <option value="">Todos</option>
              {users.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
          <div className="settings-field">
            <label htmlFor="activity-module">Tela</label>
            <select id="activity-module" value={filters.module} onChange={event => update("module", event.target.value)}>
              <option value="">Todas</option>
              {AUDIT_MODULES.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
          <div className="settings-field activity-search">
            <label htmlFor="activity-search">Pesquisar</label>
            <div className="activity-search-box">
              <Search size={15} />
              <input
                id="activity-search"
                value={filters.search}
                onChange={event => update("search", event.target.value)}
                placeholder="Ex.: nome do cliente, valor, descrição"
              />
            </div>
          </div>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {errorMessage && <div className="settings-message settings-message-error">{errorMessage}</div>}

        {loading ? (
          <small className="cert-muted">Carregando...</small>
        ) : logs.length === 0 ? (
          <div className="activity-empty">
            <History size={22} />
            Nenhuma atividade neste período{applied.userName || applied.module || applied.search ? " com estes filtros" : ""}.
          </div>
        ) : (
          <>
            <div className="settings-table-wrapper">
              <table className="settings-table activity-table">
                <thead>
                  <tr>
                    <th>Data e hora</th>
                    <th>Usuário</th>
                    <th>Tela</th>
                    <th>O que foi feito</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map(log => {
                    const when = formatWhen(log.created_at);
                    return (
                      <tr key={log.id}>
                        <td className="activity-when">
                          <strong>{when.day}</strong>
                          <small>{when.time}</small>
                        </td>
                        <td>{log.user_name}</td>
                        <td><span className="activity-module">{log.module}</span></td>
                        <td className="activity-message">{log.message}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="activity-footer">
              <small className="cert-muted">{logs.length} atividade(s) mostrada(s)</small>
              {hasMore && (
                <button
                  type="button"
                  className="settings-button settings-button-secondary"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                >
                  {loadingMore ? "Carregando..." : "Carregar mais"}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default ActivityLogSettings;
