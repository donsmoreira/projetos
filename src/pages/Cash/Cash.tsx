import {
  useCallback,
  useEffect,
  useMemo,
  useState
} from "react";

import {
  Banknote,
  Landmark,
  Lock,
  LockOpen,
  Printer,
  RotateCcw,
  Trash2
} from "lucide-react";

import { Link } from "react-router-dom";

import EntryDimensions from "../../components/EntryDimensions/EntryDimensions";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import {
  deleteBankTransaction,
  deleteTransfer,
  listAccountsWithBalance,
  listBankTransactions
} from "../../services/bankAccountsService";

import {
  listCashSessions,
  listOpenSessions,
  reopenCashSession
} from "../../services/cashSessionService";
import { printSessionClosing } from "../../services/cashClosingService";
import { listAllBusinessDimensions } from "../../services/businessDimensionsService";
import { listCashReceipts } from "../../services/cashReceiptsService";
import { listCashSales } from "../../services/cashSalesService";
import { listCompanyMembers } from "../../services/companyService";

import type {
  AccountWithBalance,
  BankTransaction
} from "../../types/bankAccount";
import type { BusinessDimension } from "../../types/businessDimension";
import type { CashReceipt } from "../../types/cashReceipt";
import type { CashSale } from "../../types/cashSale";
import type { CashSession } from "../../types/cashSession";

import { formatCurrency } from "../../utils/currency";
import {
  buildCashFlow,
  getOriginLabel
} from "../../utils/cashFlow";

import PrintClosingForm from "./components/PrintClosingForm";
import ReceiptsTable from "../CashPos/components/ReceiptsTable";
import SalesTable from "../CashPos/components/SalesTable";
import { printSaleReceipt } from "../../utils/saleReceipt";

import { useCompany, usePermissions } from "../../hooks/useCompany";

import "./Cash.css";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";

function formatDateTime(value: string | null) {
  if (!value) {
    return "—";
  }

  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function differenceClass(value: number | null) {
  if (!value) {
    return "";
  }

  return value > 0 ? "is-income" : "is-expense";
}

function toISODate(date: Date) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().split("T")[0];
}

function getMonthStart() {
  const today = new Date();
  return toISODate(new Date(today.getFullYear(), today.getMonth(), 1));
}

function formatDate(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function fetchAccounts(): Promise<[AccountWithBalance[], Map<string, CashSession>]> {
  return Promise.all([
    listAccountsWithBalance("caixa"),
    listOpenSessions()
  ]);
}

/** Controle de caixa: só os registros. Vender, abrir, fechar e movimentar ficam na tela Caixa. */
function Cash() {
  const permissions = usePermissions("caixa");
  const { active } = useCompany();
  const companyId = active?.company.id ?? "";

  const [openSessions, setOpenSessions] =
    useState<Map<string, CashSession>>(new Map());

  const [sessions, setSessions] =
    useState<CashSession[]>([]);

  const [userNames, setUserNames] =
    useState<Map<string, string>>(new Map());

  const [cashAccounts, setCashAccounts] =
    useState<AccountWithBalance[]>([]);

  // Caixa que está na tela e caixa escolhido no filtro (só vale depois do Buscar)
  const [selectedId, setSelectedId] =
    useState("");

  const [draftId, setDraftId] =
    useState("");

  const [sales, setSales] =
    useState<CashSale[]>([]);
  const [receipts, setReceipts] =
    useState<CashReceipt[]>([]);

  const [transactions, setTransactions] =
    useState<BankTransaction[]>([]);

  const [dimensions, setDimensions] =
    useState<BusinessDimension[]>([]);

  const [startDate, setStartDate] =
    useState(getMonthStart());

  const [endDate, setEndDate] =
    useState(toISODate(new Date()));

  // O período só vale depois de clicar em Buscar
  const searchFilters =
    useAppliedFilters({ startDate, endDate });

  const [loading, setLoading] =
    useState(true);

  const [loadingFlow, setLoadingFlow] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  // Fechamento escolhido para imprimir de novo
  const [printing, setPrinting] =
    useState<CashSession | null>(null);

  const applyAccounts = useCallback((
    [cash, open]: [AccountWithBalance[], Map<string, CashSession>]
  ) => {
    setCashAccounts(cash);
    setOpenSessions(open);

    const keep = (current: string) =>
      cash.some(account => account.id === current)
        ? current
        : cash[0]?.id ?? "";

    setSelectedId(keep);
    setDraftId(keep);
  }, []);

  const loadAccounts = useCallback(async () => {
    applyAccounts(await fetchAccounts());
  }, [applyAccounts]);

  useEffect(() => {
    let active = true;

    fetchAccounts()
      .then(data => {
        if (active) {
          applyAccounts(data);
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
  }, [applyAccounts]);

  const loadFlow = useCallback(async (cashId: string) => {
    if (!cashId) {
      setTransactions([]);
      return;
    }

    setLoadingFlow(true);

    try {
      const [flowRows, sessionRows] = await Promise.all([
        listBankTransactions(cashId),
        listCashSessions(cashId)
      ]);
      setTransactions(flowRows);
      setSessions(sessionRows);
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível carregar o fluxo de caixa."));
    } finally {
      setLoadingFlow(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    if (!selectedId) {
      return;
    }

    Promise.all([
      listBankTransactions(selectedId),
      listCashSessions(selectedId)
    ])
      .then(([data, sessionRows]) => {
        if (active) {
          setTransactions(data);
          setSessions(sessionRows);
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(getErrorMessage(error, "Não foi possível carregar o fluxo de caixa."));
        }
      });

    return () => {
      active = false;
    };
  }, [selectedId]);

  // Vendas do caixa no período buscado
  const { startDate: salesStart, endDate: salesEnd } = searchFilters.applied;

  useEffect(() => {
    let active = true;

    if (!selectedId || !salesStart || !salesEnd || salesStart > salesEnd) {
      return;
    }

    const filters = { cashAccountId: selectedId, startDate: salesStart, endDate: salesEnd };

    Promise.all([listCashSales(filters), listCashReceipts(filters)])
      .then(([saleRows, receiptRows]) => {
        if (active) {
          setSales(saleRows);
          setReceipts(receiptRows);
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(getErrorMessage(error, "Não foi possível carregar as vendas."));
        }
      });

    return () => {
      active = false;
    };
  }, [selectedId, salesStart, salesEnd]);

  // Nomes dos centros e unidades das movimentações manuais
  useEffect(() => {
    let mounted = true;

    listAllBusinessDimensions()
      .then(rows => {
        if (mounted) {
          setDimensions(rows);
        }
      })
      .catch(() => {
        // Sem os nomes a lista continua funcionando
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Nomes de quem abriu/fechou (usuários da empresa)
  useEffect(() => {
    let active = true;

    if (!companyId) {
      return;
    }

    listCompanyMembers(companyId)
      .then(members => {
        if (active) {
          setUserNames(new Map(members.map(member => [member.userId, member.fullName || member.email])));
        }
      })
      .catch(() => {
        // Sem os nomes o histórico continua funcionando
      });

    return () => {
      active = false;
    };
  }, [companyId]);

  const selectedCash = cashAccounts.find(
    account => account.id === selectedId
  );

  const selectedSession = openSessions.get(selectedId);
  const isBackoffice = selectedCash?.cash_role === "retaguarda";
  const closedSessionIds = new Set(
    sessions.filter(session => session.status === "fechado").map(session => session.id)
  );

  /** Lançamento travado: é de turno fechado ou foi criado por um fechamento */
  function isLocked(row: BankTransaction) {
    return (
      row.reference_type === "cash_closing" ||
      row.reference_type === "cash_opening" ||
      Boolean(row.cash_session_id && closedSessionIds.has(row.cash_session_id))
    );
  }
  const lastSession = sessions[0];
  // Ao trocar de caixa, não mostra as vendas do anterior
  const visibleSales = sales.filter(sale => sale.cash_account_id === selectedId);
  const visibleReceipts = receipts.filter(receipt => receipt.cash_account_id === selectedId);

  function userName(id: string | null) {
    return (id && userNames.get(id)) || "—";
  }

  async function handleReopen(session: CashSession) {
    if (!await appConfirm(
      "Reabrir este fechamento? O que ele lançou (quebra de caixa, envio para a retaguarda e depósito) será desfeito e o caixa volta a ficar aberto."
    )) {
      return;
    }

    try {
      await reopenCashSession(session.id);
      await refreshAll();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível reabrir o caixa."));
    }
  }

  const flow = useMemo(() => {
    const { startDate, endDate } = searchFilters.applied;

    if (!selectedCash || startDate > endDate) {
      return null;
    }

    return buildCashFlow(
      selectedCash.initial_balance,
      transactions,
      startDate,
      endDate
    );
  }, [selectedCash, transactions, searchFilters.applied]);

  async function refreshAll() {
    await loadAccounts();
    await loadFlow(selectedId);
  }

  async function handleDeleteMovement(transaction: BankTransaction) {
    const isTransfer = transaction.transaction_type === "transfer";

    const message = isTransfer
      ? `Desfazer a transferência "${transaction.description}"? As duas pontas (caixa e banco) serão apagadas.`
      : `Excluir a movimentação "${transaction.description}"?`;

    if (!await appConfirm(message)) {
      return;
    }

    try {
      if (isTransfer && transaction.reference_id) {
        await deleteTransfer(transaction.reference_id);
      } else {
        await deleteBankTransaction(transaction.id);
      }

      await refreshAll();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível excluir a movimentação."));
    }
  }

  return (
    <div className="cash-page">
      <section className="cash-header">
        <div>
          <h2>Controle de caixa</h2>

          <p>
            Registros do dinheiro físico: movimentações, vendas, aberturas e fechamentos.
          </p>
        </div>

        <Link to="/caixa/pdv" className="cash-new-button cash-header-link">
          Ir para o Caixa
        </Link>
      </section>

      {loading && (
        <div className="cash-state">
          Carregando caixas...
        </div>
      )}

      {!loading && errorMessage && (
        <div className="cash-state cash-state-error">
          {errorMessage}
        </div>
      )}

      {!loading && !errorMessage && cashAccounts.length === 0 && (
        <div className="cash-state">
          <Banknote size={32} />

          <h3>Nenhum caixa cadastrado</h3>

          <p>
            Cadastre um caixa (ex.: "Caixa principal" ou "Carteira") para lançar pagamentos e recebimentos em dinheiro.
          </p>

          <Link to="/caixa/cadastro" className="cash-new-button cash-header-link">
            Ir para o Cadastro de caixas
          </Link>
        </div>
      )}

      {!loading && !errorMessage && cashAccounts.length > 0 && (
        <>
          {selectedCash && (
            <section className="cash-flow">
              <header className="cash-flow-header">
                <div>
                  <h3>Fluxo de caixa · {selectedCash.name}</h3>
                  <p>
                    Saldo atual: <strong>{formatCurrency(selectedCash.balance)}</strong>
                  </p>
                  <span className={`cash-status ${isBackoffice ? "is-backoffice" : selectedSession ? "is-open" : "is-closed"}`}>
                    {isBackoffice ? (
                      <><Landmark size={12} /> Retaguarda</>
                    ) : selectedSession ? (
                      <><LockOpen size={12} /> Aberto desde {formatDateTime(selectedSession.opened_at)}</>
                    ) : (
                      <><Lock size={12} /> Fechado</>
                    )}
                  </span>
                </div>

                <form
                  className="cash-flow-period"
                  onSubmit={event => {
                    event.preventDefault();
                    searchFilters.apply();
                    setSelectedId(draftId);
                  }}
                >
                  <label>
                    Caixa
                    <select value={draftId} onChange={event => setDraftId(event.target.value)}>
                      {cashAccounts.map(account => (
                        <option key={account.id} value={account.id}>{account.name}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    De
                    <input
                      type="date"
                      value={startDate}
                      onChange={event => setStartDate(event.target.value)}
                    />
                  </label>

                  <label>
                    Até
                    <input
                      type="date"
                      value={endDate}
                      onChange={event => setEndDate(event.target.value)}
                    />
                  </label>

                  <FilterSearchButton pending={searchFilters.pending || draftId !== selectedId} />
                </form>
              </header>

              {searchFilters.applied.startDate > searchFilters.applied.endDate && (
                <div className="cash-state cash-state-error">
                  A data inicial não pode ser maior que a final.
                </div>
              )}

              {flow && (
                <>
                  <div className="cash-flow-summary">
                    <div>
                      <span>Saldo anterior</span>
                      <strong>{formatCurrency(flow.openingBalance)}</strong>
                    </div>

                    <div>
                      <span>Entradas</span>
                      <strong className="is-income">+ {formatCurrency(flow.totalIncome)}</strong>
                    </div>

                    <div>
                      <span>Saídas</span>
                      <strong className="is-expense">− {formatCurrency(flow.totalExpense)}</strong>
                    </div>

                    <div>
                      <span>Saldo final</span>
                      <strong>{formatCurrency(flow.closingBalance)}</strong>
                    </div>
                  </div>

                  {loadingFlow ? (
                    <div className="cash-state">Carregando movimentações...</div>
                  ) : flow.rows.length === 0 ? (
                    <div className="cash-state">
                      Nenhuma movimentação neste período.
                    </div>
                  ) : (
                    <div className="cash-table-wrapper">
                      <table className="cash-table">
                        <thead>
                          <tr>
                            <th>Data</th>
                            <th>Descrição</th>
                            <th>Origem</th>
                            <th className="is-number">Entrada</th>
                            <th className="is-number">Saída</th>
                            <th className="is-number">Saldo</th>
                            <th aria-label="Ações" />
                          </tr>
                        </thead>

                        <tbody>
                          {flow.rows.map(row => (
                            <tr key={row.id}>
                              <td>{formatDate(row.transaction_date)}</td>
                              <td className="cash-table-description">
                                {row.description}
                                <EntryDimensions
                                  dimensions={dimensions}
                                  ids={[row.cost_center_id, row.profit_center_id, row.business_unit_id]}
                                />
                              </td>
                              <td>
                                <span className={`cash-origin cash-origin-${row.transaction_type}`}>
                                  {row.transaction_type === "manual"
                                    ? row.value < 0 ? "Sangria" : "Suprimento"
                                    : getOriginLabel(row.transaction_type)}
                                </span>
                              </td>
                              <td className="is-number is-income">
                                {row.income ? formatCurrency(row.income) : ""}
                              </td>
                              <td className="is-number is-expense">
                                {row.expense ? formatCurrency(row.expense) : ""}
                              </td>
                              <td className="is-number">
                                <strong>{formatCurrency(row.balance)}</strong>
                              </td>
                              <td className="cash-table-actions">
                                {(row.transaction_type === "manual" || row.transaction_type === "transfer") && !isLocked(row) ? (
                                  <>{permissions.canDelete && (
<button
                                    type="button"
                                    className="cash-icon-button cash-icon-danger"
                                    onClick={() => handleDeleteMovement(row)}
                                    title={row.transaction_type === "transfer" ? "Desfazer transferência" : "Excluir movimentação"}
                                    aria-label="Excluir movimentação"
                                  >
                                    <Trash2 size={14} />
                                  </button>
)}</>
                                ) : (
                                  <span
                                    className="cash-table-locked"
                                    title={
                                      isLocked(row)
                                        ? "Lançamento de caixa fechado: só o administrador pode reabrir o fechamento."
                                        : row.description.startsWith("Recebimento: Venda nº ")
                                          ? "Para desfazer, cancele a venda na tela Caixa."
                                          : "Para desfazer, use o estorno em Contas a Pagar ou Contas a Receber."
                                    }
                                  >
                                    {isLocked(row) ? <Lock size={12} /> : "—"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {selectedCash && selectedCash.cash_role === "operacao" && (
            <section className="cash-flow">
              <header className="cash-flow-header">
                <div>
                  <h3>Vendas · {selectedCash.name}</h3>
                  <p>Todas as formas de pagamento no período buscado. Para cancelar uma venda do turno aberto, use a tela Caixa.</p>
                </div>
              </header>

              {visibleSales.length === 0 ? (
                <div className="cash-state">Nenhuma venda neste período.</div>
              ) : (
                <SalesTable
                  sales={visibleSales}
                  onPrint={sale => active && printSaleReceipt(sale, active.company)}
                />
              )}
            </section>
          )}

          {selectedCash && selectedCash.cash_role === "operacao" && visibleReceipts.length > 0 && (
            <section className="cash-flow">
              <header className="cash-flow-header">
                <div>
                  <h3>Recebimentos de crediário · {selectedCash.name}</h3>
                  <p>Contas de clientes recebidas neste caixa no período buscado. Para estornar, use Contas a Receber.</p>
                </div>
              </header>

              <ReceiptsTable receipts={visibleReceipts} />
            </section>
          )}

          {selectedCash && selectedCash.cash_role === "operacao" && (
            <section className="cash-flow">
              <header className="cash-flow-header">
                <div>
                  <h3>Aberturas e fechamentos · {selectedCash.name}</h3>
                  <p>Turnos do caixa: troco conferido na abertura, contagem no fechamento e para onde foi o dinheiro.</p>
                </div>
              </header>

              {sessions.length === 0 ? (
                <div className="cash-state">
                  Este caixa ainda não foi aberto. Abra na tela Caixa para começar o primeiro turno.
                </div>
              ) : (
                <div className="cash-table-wrapper">
                  <table className="cash-table cash-sessions-table">
                    <thead>
                      <tr>
                        <th>Abertura</th>
                        <th className="is-number">Troco</th>
                        <th>Fechamento</th>
                        <th className="is-number">Esperado</th>
                        <th className="is-number">Contado</th>
                        <th className="is-number">Diferença</th>
                        <th className="is-number">Retaguarda</th>
                        <th className="is-number">Depósito</th>
                        <th className="is-number">Reserva</th>
                        <th aria-label="Ações" />
                      </tr>
                    </thead>

                    <tbody>
                      {sessions.map(session => {
                        const isOpen = session.status === "aberto";
                        const canReopen =
                          permissions.isAdmin &&
                          !isOpen &&
                          session.id === lastSession?.id;

                        return (
                          <tr key={session.id}>
                            <td>
                              {formatDateTime(session.opened_at)}
                              <small className="cash-table-sub">{userName(session.opened_by)}</small>
                            </td>
                            <td className="is-number">
                              {formatCurrency(session.opening_counted)}
                              {session.opening_difference !== 0 && (
                                <small className={`cash-table-sub ${differenceClass(session.opening_difference)}`}>
                                  {session.opening_difference > 0 ? "sobra " : "falta "}
                                  {formatCurrency(Math.abs(session.opening_difference))}
                                </small>
                              )}
                            </td>
                            <td>
                              {isOpen ? (
                                <span className="cash-status is-open"><LockOpen size={12} /> Aberto</span>
                              ) : (
                                <>
                                  {formatDateTime(session.closed_at)}
                                  <small className="cash-table-sub">{userName(session.closed_by)}</small>
                                </>
                              )}
                            </td>
                            <td className="is-number">{isOpen ? "" : formatCurrency(session.closing_expected ?? 0)}</td>
                            <td className="is-number">{isOpen ? "" : formatCurrency(session.closing_counted ?? 0)}</td>
                            <td className={`is-number ${differenceClass(session.closing_difference)}`}>
                              {isOpen ? "" : formatCurrency(session.closing_difference ?? 0)}
                            </td>
                            <td className="is-number">{isOpen || !session.to_backoffice ? "" : formatCurrency(session.to_backoffice)}</td>
                            <td className="is-number">{isOpen || !session.to_bank ? "" : formatCurrency(session.to_bank)}</td>
                            <td className="is-number"><strong>{isOpen ? "" : formatCurrency(session.reserve ?? 0)}</strong></td>
                            <td className="cash-table-actions">
                              {!isOpen && (
                                <button
                                  type="button"
                                  className="cash-icon-button"
                                  onClick={() => setPrinting(session)}
                                  title="Imprimir este fechamento"
                                  aria-label="Imprimir fechamento"
                                >
                                  <Printer size={14} />
                                </button>
                              )}
                              {canReopen && (
                                <button
                                  type="button"
                                  className="cash-icon-button"
                                  onClick={() => void handleReopen(session)}
                                  title="Reabrir este fechamento (administrador)"
                                  aria-label="Reabrir fechamento"
                                >
                                  <RotateCcw size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {printing && selectedCash && active && (
        <Modal
          title="Imprimir fechamento"
          subtitle={`${selectedCash.name} · fechado em ${formatDateTime(printing.closed_at)}`}
          onClose={() => setPrinting(null)}
        >
          <PrintClosingForm
            onCancel={() => setPrinting(null)}
            onPrint={async format => {
              await printSessionClosing(active.company, selectedCash, printing.id, format);
              setPrinting(null);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export default Cash;
