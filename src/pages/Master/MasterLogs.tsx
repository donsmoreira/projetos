import { useCallback, useEffect, useMemo, useState } from "react";

import { History, RefreshCw, Search } from "lucide-react";

import { AUDIT_MODULES, AUDIT_PAGE_SIZE, listAuditLogs } from "../../services/auditLogService";
import type { AuditLog, AuditLogFilters } from "../../services/auditLogService";
import { listMasterClients } from "../../services/masterService";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import type { MasterClient } from "../../types/plan";

import "../Settings/Settings.css";
import "./Master.css";

function isoDaysAgo(days: number) {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000 - days * 86400000).toISOString().slice(0, 10);
}

/** Painel Master → Registro de atividades de todos os clientes (só leitura) */
function MasterLogs() {
  const [clients, setClients] = useState<MasterClient[]>([]);
  const [groupId, setGroupId] = useState("");
  const [filters, setFilters] = useState<AuditLogFilters>(() => ({
    from: isoDaysAgo(30), to: isoDaysAgo(0), userName: "", module: "", search: ""
  }));
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters({ groupId, filters });
  const applied = searchFilters.applied;

  // Nome da empresa e do cliente de cada registro
  const companyNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const client of clients) {
      for (const company of client.companies) {
        map[company.id] = `ID ${client.group_id} · ${company.trade_name || company.name}`;
      }
    }
    return map;
  }, [clients]);

  const companyIds = useMemo(
    () => (applied.groupId ? clients.find(item => String(item.group_id) === applied.groupId)?.companies.map(c => c.id) ?? [] : undefined),
    [clients, applied.groupId]
  );

  const load = useCallback(async (current: AuditLogFilters, ids: string[] | undefined, offset: number) => {
    try {
      setLoading(true);
      setErrorMessage("");
      const data = await listAuditLogs({ ...current, companyIds: ids }, offset);
      setLogs(old => (offset === 0 ? data : [...old, ...data]));
      setHasMore(data.length === AUDIT_PAGE_SIZE);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar o registro.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    listMasterClients()
      .then(list => {
        if (alive) setClients(list);
      })
      .catch(error => {
        if (alive) setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os clientes.");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(applied.filters, companyIds, 0), 0);
    return () => window.clearTimeout(timer);
  }, [applied.filters, companyIds, load]);

  function update<K extends keyof AuditLogFilters>(key: K, value: AuditLogFilters[K]) {
    setFilters(current => ({ ...current, [key]: value }));
  }

  return (
    <div className="settings-page activity-page">
      <header className="settings-header">
        <div>
          <h2>Registro dos clientes</h2>
          <p>Atividades de todos os clientes, só para leitura.</p>
        </div>
        <button type="button" className="settings-button settings-button-secondary" onClick={() => void load(applied.filters, companyIds, 0)} disabled={loading}>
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
            <label htmlFor="mlog-client">Cliente</label>
            <select id="mlog-client" value={groupId} onChange={event => setGroupId(event.target.value)}>
              <option value="">Todos</option>
              {clients.map(client => (
                <option key={client.group_id} value={String(client.group_id)}>ID {client.group_id} · {client.group_name}</option>
              ))}
            </select>
          </div>
          <div className="settings-field">
            <label htmlFor="mlog-from">De</label>
            <input id="mlog-from" type="date" value={filters.from} onChange={event => update("from", event.target.value)} />
          </div>
          <div className="settings-field">
            <label htmlFor="mlog-to">Até</label>
            <input id="mlog-to" type="date" value={filters.to} onChange={event => update("to", event.target.value)} />
          </div>
          <div className="settings-field">
            <label htmlFor="mlog-module">Tela</label>
            <select id="mlog-module" value={filters.module} onChange={event => update("module", event.target.value)}>
              <option value="">Todas</option>
              {AUDIT_MODULES.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div className="settings-field activity-search">
            <label htmlFor="mlog-search">Pesquisar</label>
            <div className="activity-search-box">
              <Search size={15} />
              <input id="mlog-search" value={filters.search} onChange={event => update("search", event.target.value)} placeholder="Texto, nome, valor" />
            </div>
          </div>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {errorMessage && <div className="settings-message settings-message-error">{errorMessage}</div>}

        {loading && logs.length === 0 ? (
          <small className="cert-muted">Carregando...</small>
        ) : logs.length === 0 ? (
          <div className="activity-empty"><History size={22} /> Nenhuma atividade neste período.</div>
        ) : (
          <>
            <div className="settings-table-wrapper">
              <table className="settings-table activity-table">
                <thead>
                  <tr>
                    <th>Data e hora</th>
                    <th>Cliente / empresa</th>
                    <th>Usuário</th>
                    <th>Tela</th>
                    <th>O que foi feito</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map(log => {
                    const when = new Date(log.created_at);
                    return (
                      <tr key={log.id}>
                        <td className="activity-when">
                          <strong>{when.toLocaleDateString("pt-BR")}</strong>
                          <small>{when.toLocaleTimeString("pt-BR")}</small>
                        </td>
                        <td>{companyNames[log.company_id] ?? "Empresa removida"}</td>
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
                <button type="button" className="settings-button settings-button-secondary" onClick={() => void load(applied.filters, companyIds, logs.length)} disabled={loading}>
                  {loading ? "Carregando..." : "Carregar mais"}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default MasterLogs;
