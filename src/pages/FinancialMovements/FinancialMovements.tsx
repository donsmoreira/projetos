import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Undo2, X } from "lucide-react";

import {
  deleteTransfer,
  listAccountsWithBalance,
  listMovementOrigins,
  listMovements,
  MAX_MOVEMENTS
} from "../../services/bankAccountsService";
import type { MovementFilters, MovementOrigin } from "../../services/bankAccountsService";
import { listOpenSessions } from "../../services/cashSessionService";
import { listAllBusinessDimensions } from "../../services/businessDimensionsService";
import type { AccountWithBalance, BankTransaction } from "../../types/bankAccount";
import type { BusinessDimension } from "../../types/businessDimension";

import EntryDimensions from "../../components/EntryDimensions/EntryDimensions";
import CurrencyInput from "../../components/CurrencyInput/CurrencyInput";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { usePermissions } from "../../hooks/useCompany";
import { formatAccountLabel } from "../../utils/bank";
import { getOriginLabel } from "../../utils/cashFlow";
import { formatCurrency } from "../../utils/currency";

import TransferForm from "./components/TransferForm";

import "../BankAccounts/BankAccounts.css";
import "./FinancialMovements.css";

type DraftFilters = {
  startDate: string;
  endDate: string;
  /** "" = todas · "bancos" · "caixas" · ou o id da conta */
  account: string;
  type: string;
  /** Descrição aproximada: as palavras em qualquer ordem, sem ligar para acento */
  description: string;
  document: string;
  /** Valor exato (0 = qualquer valor) */
  value: number;
};

/** Minúsculas e sem acento, para comparar textos */
function normalize(text: string | null | undefined) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Só letras e números (NF-0123 e nf 0123 viram "nf0123") */
function compact(text: string | null | undefined) {
  return normalize(text).replace(/[^a-z0-9]/g, "");
}

const TYPES = ["transfer", "manual", "payable_payment", "receivable_receipt", "card_settlement", "cash_adjustment"];

function toISO(date: Date) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().split("T")[0];
}

function defaultFilters(): DraftFilters {
  const today = new Date();
  return {
    startDate: toISO(new Date(today.getFullYear(), today.getMonth(), 1)),
    endDate: toISO(today),
    account: "",
    type: "",
    description: "",
    document: "",
    value: 0
  };
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function FinancialMovements() {
  const permissions = usePermissions("contas_bancarias");

  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [openCashIds, setOpenCashIds] = useState<Set<string>>(new Set());
  const [movements, setMovements] = useState<BankTransaction[]>([]);
  // Fornecedor/cliente e conta gerencial de cada pagamento/recebimento
  const [origins, setOrigins] = useState<Map<string, MovementOrigin>>(new Map());

  const [dimensions, setDimensions] = useState<BusinessDimension[]>([]);

  const [draft, setDraft] = useState<DraftFilters>(defaultFilters);
  const [applied, setApplied] = useState<DraftFilters>(defaultFilters);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [success, setSuccess] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(async (filters: DraftFilters) => {
    try {
      setLoading(true);
      setErrorMessage("");

      const [accountList, openSessions] = await Promise.all([
        listAccountsWithBalance(),
        listOpenSessions()
      ]);

      const accountIds =
        filters.account === "bancos"
          ? accountList.filter(a => a.account_type === "banco").map(a => a.id)
          : filters.account === "caixas"
            ? accountList.filter(a => a.account_type === "caixa").map(a => a.id)
            : filters.account
              ? [filters.account]
              : [];

      const query: MovementFilters = {
        startDate: filters.startDate,
        endDate: filters.endDate,
        accountIds,
        type: filters.type
      };

      // "Todos os bancos/caixas" sem nenhuma conta cadastrada: nada para buscar
      const list = filters.account && accountIds.length === 0 ? [] : await listMovements(query);
      const originMap = await listMovementOrigins(list);

      setAccounts(accountList);
      setOpenCashIds(new Set(openSessions.keys()));
      setMovements(list);
      setOrigins(originMap);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar as movimentações.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Carrega ao abrir a tela (fora do efeito, para não atualizar a tela dentro dele)
  useEffect(() => {
    const timer = window.setTimeout(() => void load(defaultFilters()), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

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

  const accountById = useMemo(
    () => new Map(accounts.map(account => [account.id, account])),
    [accounts]
  );

  const banks = accounts.filter(account => account.account_type === "banco");
  const cashes = accounts.filter(account => account.account_type === "caixa");

  // Descrição, Nº do documento e valor filtram o que já veio do período
  const rows = useMemo(() => {
    const words = normalize(applied.description).split(/\s+/).filter(Boolean);
    const document = compact(applied.document);
    const value = round(applied.value);

    return movements.filter(row => {
      if (words.length > 0) {
        const text = normalize(row.description);
        if (!words.every(word => text.includes(word))) return false;
      }

      if (document && !compact(row.document_number).includes(document)) {
        return false;
      }

      if (value > 0 && round(Math.abs(row.value)) !== value) {
        return false;
      }

      return true;
    });
  }, [movements, applied.description, applied.document, applied.value]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const row of rows) {
      if (row.value >= 0) income += row.value;
      else expense += -row.value;
    }
    return { income: round(income), expense: round(expense), result: round(income - expense) };
  }, [rows]);

  function applyFilters() {
    if (draft.startDate && draft.endDate && draft.startDate > draft.endDate) {
      setErrorMessage("A data inicial está depois da data final.");
      return;
    }
    setSuccess("");
    setApplied(draft);
    void load(draft);
  }

  function clearFilters() {
    const fresh = defaultFilters();
    setDraft(fresh);
    setApplied(fresh);
    setSuccess("");
    void load(fresh);
  }

  async function handleUndo(row: BankTransaction) {
    if (!row.reference_id) return;

    const pair = movements.find(other => other.reference_id === row.reference_id && other.id !== row.id);
    const outgoing = row.value < 0 ? row : pair;
    const incoming = row.value < 0 ? pair : row;
    const route =
      outgoing && incoming
        ? ` de ${formatAccountLabel(accountById.get(outgoing.bank_account_id))} para ${formatAccountLabel(accountById.get(incoming.bank_account_id))}`
        : "";

    const ok = await appConfirm(
      `Desfazer a transferência de ${formatCurrency(Math.abs(row.value))}${route} (${formatDate(row.transaction_date)})?\n\n` +
      "As duas movimentações serão apagadas e os saldos voltam ao que eram. Se ela estava conciliada com o extrato, a linha do extrato volta para \"a conciliar\"."
    );

    if (!ok) return;

    try {
      setSuccess("");
      await deleteTransfer(row.reference_id);
      await load(applied);
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível desfazer a transferência.");
    }
  }

  async function handleSaved(message: string) {
    setModalOpen(false);
    setSuccess(message);
    await load(applied);
  }

  // Transferência do fechamento/abertura de caixa não se desfaz por aqui
  function canUndo(row: BankTransaction) {
    return (
      permissions.canDelete &&
      row.transaction_type === "transfer" &&
      Boolean(row.reference_id) &&
      row.reference_type !== "cash_closing" &&
      row.reference_type !== "cash_opening"
    );
  }

  return (
    <div className="bank-accounts-page">
      <section className="bank-accounts-header">
        <div>
          <h2>Movimento Financeiro</h2>
          <p>Todas as entradas e saídas dos bancos e caixas, com filtros. Transferências entre contas são feitas aqui.</p>
        </div>

        {permissions.canCreate && (
          <button
            type="button"
            className="bank-accounts-new-button movement-new-button"
            onClick={() => { setSuccess(""); setModalOpen(true); }}
          >
            <Plus size={16} />
            Movimentação manual
          </button>
        )}
      </section>

      <section className="bank-accounts-content">
        <div className="movement-filters">
          <div className="bank-account-field">
            <label htmlFor="mv-start">De</label>
            <input
              id="mv-start"
              type="date"
              value={draft.startDate}
              onChange={event => setDraft({ ...draft, startDate: event.target.value })}
            />
          </div>

          <div className="bank-account-field">
            <label htmlFor="mv-end">Até</label>
            <input
              id="mv-end"
              type="date"
              value={draft.endDate}
              onChange={event => setDraft({ ...draft, endDate: event.target.value })}
            />
          </div>

          <div className="bank-account-field movement-filter-account">
            <label htmlFor="mv-account">Conta bancária ou caixa</label>
            <select
              id="mv-account"
              value={draft.account}
              onChange={event => setDraft({ ...draft, account: event.target.value })}
            >
              <option value="">Todas as contas e caixas</option>
              <option value="bancos">Todos os bancos</option>
              <option value="caixas">Todos os caixas</option>
              {banks.length > 0 && (
                <optgroup label="Bancos">
                  {banks.map(account => (
                    <option key={account.id} value={account.id}>{formatAccountLabel(account)}</option>
                  ))}
                </optgroup>
              )}
              {cashes.length > 0 && (
                <optgroup label="Caixas">
                  {cashes.map(account => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className="bank-account-field">
            <label htmlFor="mv-type">Origem</label>
            <select
              id="mv-type"
              value={draft.type}
              onChange={event => setDraft({ ...draft, type: event.target.value })}
            >
              <option value="">Todas</option>
              {TYPES.map(type => (
                <option key={type} value={type}>{getOriginLabel(type)}</option>
              ))}
            </select>
          </div>

          <div className="bank-account-field movement-filter-search">
            <label htmlFor="mv-description">Descrição aproximada</label>
            <input
              id="mv-description"
              type="search"
              value={draft.description}
              placeholder="Ex.: aluguel janeiro"
              onChange={event => setDraft({ ...draft, description: event.target.value })}
              onKeyDown={event => { if (event.key === "Enter") applyFilters(); }}
            />
          </div>

          <div className="bank-account-field">
            <label htmlFor="mv-document">Nº do documento</label>
            <input
              id="mv-document"
              type="search"
              value={draft.document}
              placeholder="Ex.: 12345"
              onChange={event => setDraft({ ...draft, document: event.target.value })}
              onKeyDown={event => { if (event.key === "Enter") applyFilters(); }}
            />
          </div>

          <div className="bank-account-field">
            <label htmlFor="mv-value">Valor (R$)</label>
            <CurrencyInput
              id="mv-value"
              value={draft.value}
              onChange={newValue => setDraft({ ...draft, value: newValue })}
            />
          </div>

          <div className="movement-filter-buttons">
            <FilterSearchButton
              onClick={applyFilters}
              pending={JSON.stringify(draft) !== JSON.stringify(applied)}
              disabled={loading}
            />

            <button
              type="button"
              className="bank-account-button bank-account-button-secondary movement-button"
              onClick={clearFilters}
              disabled={loading}
              title="Voltar ao mês atual, todas as contas"
            >
              Limpar
            </button>
          </div>
        </div>

        {success && <div className="movement-success">{success}</div>}

        {loading && <div className="bank-accounts-state">Carregando movimentações...</div>}

        {!loading && errorMessage && (
          <div className="bank-accounts-state bank-accounts-state-error">{errorMessage}</div>
        )}

        {!loading && !errorMessage && (
          <>
            <div className="movement-totals">
              <div>
                <span>Entradas</span>
                <strong className="movement-income">{formatCurrency(totals.income)}</strong>
              </div>
              <div>
                <span>Saídas</span>
                <strong className="movement-expense">{formatCurrency(totals.expense)}</strong>
              </div>
              <div>
                <span>Resultado</span>
                <strong className={totals.result < 0 ? "movement-expense" : "movement-income"}>
                  {formatCurrency(totals.result)}
                </strong>
              </div>
              <div>
                <span>Movimentações</span>
                <strong>{rows.length}</strong>
              </div>
            </div>

            {rows.length === 0 ? (
              <div className="bank-accounts-empty">
                <h3>Nenhuma movimentação encontrada</h3>
                <p>Mude o período ou os filtros e clique em "Buscar".</p>
              </div>
            ) : (
              <div className="bank-accounts-table-wrapper">
                <table className="bank-accounts-table movement-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Nº doc.</th>
                      <th>Cliente / fornecedor</th>
                      <th className="bank-accounts-value-column">Valor</th>
                      <th>Conta gerencial</th>
                      <th>Conta</th>
                      {permissions.canDelete && <th className="bank-accounts-actions-column">Desfazer</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(row => {
                      const account = accountById.get(row.bank_account_id);
                      const origin = row.reference_id ? origins.get(row.reference_id) : undefined;
                      return (
                        <tr key={row.id}>
                          <td>{formatDate(row.transaction_date)}</td>
                          <td className="movement-document-cell">{row.document_number || "—"}</td>
                          <td className="movement-description">
                            <strong>{origin?.party || "—"}</strong>
                            <span className="movement-subtext">{row.description}</span>
                            <span className={`movement-origin movement-origin-${row.transaction_type}`}>
                              {getOriginLabel(row.transaction_type)}
                            </span>
                          </td>
                          <td
                            className={`bank-accounts-value-column movement-value ${row.value < 0 ? "movement-expense" : "movement-income"}`}
                            title={row.value < 0 ? "Saída" : "Entrada"}
                          >
                            {row.value < 0 ? `− ${formatCurrency(-row.value)}` : `+ ${formatCurrency(row.value)}`}
                          </td>
                          <td>
                            {origin?.category || "—"}
                            <EntryDimensions
                              dimensions={dimensions}
                              ids={[row.cost_center_id, row.profit_center_id, row.business_unit_id]}
                            />
                          </td>
                          <td>
                            {account?.account_type === "caixa" ? account.name : formatAccountLabel(account)}
                            {account?.account_type === "caixa" && <span className="movement-tag">caixa</span>}
                          </td>
                          {permissions.canDelete && (
                            <td>
                              {canUndo(row) && (
                                <div className="bank-accounts-actions">
                                  <button
                                    type="button"
                                    className="bank-accounts-action-button bank-accounts-action-danger"
                                    onClick={() => void handleUndo(row)}
                                    title="Desfazer transferência"
                                    aria-label="Desfazer transferência"
                                  >
                                    <Undo2 size={16} />
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {movements.length >= MAX_MOVEMENTS && (
              <small className="bank-account-hint">
                Mostrando as 5.000 movimentações mais recentes do período. Diminua o período para ver todas.
              </small>
            )}
          </>
        )}
      </section>

      {modalOpen && (
        <div
          className="bank-account-modal-backdrop"
          onMouseDown={event => { if (event.target === event.currentTarget) setModalOpen(false); }}
        >
          <section className="bank-account-modal" role="dialog" aria-modal="true" aria-labelledby="movement-modal-title">
            <header className="bank-account-modal-header">
              <div>
                <h2 id="movement-modal-title">Movimentação manual</h2>
                <p>Transferência entre contas: não conta como receita nem despesa.</p>
              </div>

              <button
                type="button"
                className="bank-account-modal-close"
                onClick={() => setModalOpen(false)}
                title="Fechar"
                aria-label="Fechar"
              >
                <X size={20} />
              </button>
            </header>

            <div className="bank-account-modal-body">
              <TransferForm
                accounts={accounts}
                openCashIds={openCashIds}
                onCancel={() => setModalOpen(false)}
                onSaved={handleSaved}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default FinancialMovements;
