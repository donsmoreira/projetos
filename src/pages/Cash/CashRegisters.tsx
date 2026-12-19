import {
  useCallback,
  useEffect,
  useMemo,
  useState
} from "react";

import { Link } from "react-router-dom";

import {
  Banknote,
  Landmark,
  Lock,
  LockOpen,
  Pencil,
  Search,
  Trash2
} from "lucide-react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { appAlert } from "../../components/Dialog/dialog";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { usePermissions } from "../../hooks/useCompany";
import {
  deleteBankAccount,
  listAccountsWithBalance
} from "../../services/bankAccountsService";
import { listOpenSessions } from "../../services/cashSessionService";
import { confirmDelete } from "../../services/deleteGuard";
import type { AccountWithBalance } from "../../types/bankAccount";
import type { CashSession } from "../../types/cashSession";
import { formatCurrency } from "../../utils/currency";

import CashForm from "./components/CashForm";

import "./Cash.css";

type RoleFilter = "" | "operacao" | "retaguarda";

type ModalState = { cash: AccountWithBalance | null } | null;

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

function fetchData(): Promise<[AccountWithBalance[], Map<string, CashSession>]> {
  return Promise.all([
    listAccountsWithBalance("caixa"),
    listOpenSessions()
  ]);
}

/** Cadastro de caixas: criar, editar e excluir. O dia a dia fica no Controle de caixa. */
function CashRegisters() {
  const permissions = usePermissions("caixa");

  const [cashAccounts, setCashAccounts] = useState<AccountWithBalance[]>([]);
  const [openSessions, setOpenSessions] = useState<Map<string, CashSession>>(new Map());
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [modal, setModal] = useState<ModalState>(null);

  const [name, setName] = useState("");
  const [role, setRole] = useState<RoleFilter>("");
  const filters = useAppliedFilters({ name, role });

  const apply = useCallback(([cash, open]: [AccountWithBalance[], Map<string, CashSession>]) => {
    setCashAccounts(cash);
    setOpenSessions(open);
  }, []);

  useEffect(() => {
    let active = true;

    fetchData()
      .then(data => {
        if (active) {
          apply(data);
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(getErrorMessage(error, "Não foi possível carregar os caixas."));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [apply]);

  async function reload() {
    try {
      setErrorMessage("");
      apply(await fetchData());
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível carregar os caixas."));
    }
  }

  const visible = useMemo(() => {
    const term = normalize(filters.applied.name);

    return cashAccounts.filter(cash =>
      (!term || normalize(cash.name).includes(term)) &&
      (!filters.applied.role || (cash.cash_role ?? "operacao") === filters.applied.role)
    );
  }, [cashAccounts, filters.applied]);

  async function handleSaved() {
    setModal(null);
    await reload();
  }

  async function handleDelete(cash: AccountWithBalance) {
    if (cash.transactionCount > 0) {
      await appAlert(
        `O caixa "${cash.name}" já tem ${cash.transactionCount} movimentações e não pode ser excluído. Assim o histórico do fluxo de caixa fica preservado.`
      );
      return;
    }

    if (!await confirmDelete("bank_accounts", cash.id, `Tem certeza que deseja excluir o caixa "${cash.name}"?`)) {
      return;
    }

    try {
      await deleteBankAccount(cash.id);
      await reload();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível excluir o caixa."));
    }
  }

  return (
    <div className="cash-page">
      <section className="cash-header">
        <div>
          <h2>Cadastro de caixas</h2>
          <p>
            Os caixas de dinheiro físico da empresa. Para abrir, fechar e movimentar, use o <Link to="/caixa">Controle de caixa</Link>.
          </p>
        </div>

        {permissions.canCreate && (
          <button type="button" className="cash-new-button" onClick={() => setModal({ cash: null })}>
            Novo caixa
          </button>
        )}
      </section>

      <form
        className="cash-register-filters"
        onSubmit={event => {
          event.preventDefault();
          filters.apply();
        }}
      >
        <label className="cash-register-search">
          <Search size={16} />
          <input
            type="search"
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="Pesquisar caixa pelo nome..."
            aria-label="Pesquisar caixa pelo nome"
          />
        </label>

        <select value={role} onChange={event => setRole(event.target.value as RoleFilter)} aria-label="Função do caixa">
          <option value="">Todas as funções</option>
          <option value="operacao">Operação</option>
          <option value="retaguarda">Retaguarda (cofre)</option>
        </select>

        <FilterSearchButton pending={filters.pending} />
      </form>

      {loading && <div className="cash-state">Carregando caixas...</div>}

      {!loading && errorMessage && <div className="cash-state cash-state-error">{errorMessage}</div>}

      {!loading && !errorMessage && cashAccounts.length === 0 && (
        <div className="cash-state">
          <Banknote size={32} />
          <h3>Nenhum caixa cadastrado</h3>
          <p>
            Cadastre um caixa (ex.: "Caixa principal" ou "Carteira") para lançar pagamentos e recebimentos em dinheiro.
          </p>

          {permissions.canCreate && (
            <button type="button" className="cash-new-button" onClick={() => setModal({ cash: null })}>
              Cadastrar primeiro caixa
            </button>
          )}
        </div>
      )}

      {!loading && !errorMessage && cashAccounts.length > 0 && visible.length === 0 && (
        <div className="cash-state">Nenhum caixa encontrado com esse filtro.</div>
      )}

      {!loading && !errorMessage && visible.length > 0 && (
        <div className="cash-table-wrapper">
          <table className="cash-table">
            <thead>
              <tr>
                <th>Caixa</th>
                <th>Função</th>
                <th>Situação</th>
                <th className="is-number">Saldo</th>
                <th className="is-number">Movimentações</th>
                {(permissions.canUpdate || permissions.canDelete) && <th className="cash-table-actions">Ações</th>}
              </tr>
            </thead>

            <tbody>
              {visible.map(cash => {
                const isBackoffice = cash.cash_role === "retaguarda";
                const openSession = openSessions.get(cash.id);

                return (
                  <tr key={cash.id}>
                    <td><strong>{cash.name}</strong></td>
                    <td>
                      <span className="cash-register-role">
                        {isBackoffice ? <Landmark size={14} /> : <Banknote size={14} />}
                        {isBackoffice ? "Retaguarda (cofre)" : "Operação"}
                      </span>
                    </td>
                    <td>
                      <span className={`cash-status ${isBackoffice ? "is-backoffice" : openSession ? "is-open" : "is-closed"}`}>
                        {isBackoffice
                          ? <><Landmark size={12} /> Não abre/fecha</>
                          : openSession
                            ? <><LockOpen size={12} /> Aberto</>
                            : <><Lock size={12} /> Fechado</>}
                      </span>
                    </td>
                    <td className="is-number">{formatCurrency(cash.balance)}</td>
                    <td className="is-number">{cash.transactionCount}</td>
                    {(permissions.canUpdate || permissions.canDelete) && (
                      <td className="cash-table-actions">
                        <div className="cash-register-actions">
                          {permissions.canUpdate && (
                            <button
                              type="button"
                              className="cash-icon-button"
                              onClick={() => setModal({ cash })}
                              title="Editar caixa"
                              aria-label={`Editar ${cash.name}`}
                            >
                              <Pencil size={15} />
                            </button>
                          )}

                          {permissions.canDelete && (
                            <button
                              type="button"
                              className="cash-icon-button cash-icon-danger"
                              onClick={() => handleDelete(cash)}
                              title="Excluir caixa"
                              aria-label={`Excluir ${cash.name}`}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <Modal
          title={modal.cash ? "Editar caixa" : "Novo caixa"}
          subtitle="Caixa de dinheiro físico."
          onClose={() => setModal(null)}
        >
          <CashForm
            cash={modal.cash}
            existingNames={cashAccounts.map(account => account.name)}
            hasOpenSession={Boolean(modal.cash && openSessions.get(modal.cash.id))}
            onCancel={() => setModal(null)}
            onSaved={handleSaved}
          />
        </Modal>
      )}
    </div>
  );
}

export default CashRegisters;
