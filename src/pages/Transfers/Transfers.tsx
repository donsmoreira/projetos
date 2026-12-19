import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, ArrowLeftRight, Undo2 } from "lucide-react";

import {
  deleteTransfer,
  listAccountsWithBalance,
  listTransfers,
  transferBetweenAccounts
} from "../../services/bankAccountsService";
import type { TransferRecord } from "../../services/bankAccountsService";
import type { AccountWithBalance } from "../../types/bankAccount";

import CurrencyInput from "../../components/CurrencyInput/CurrencyInput";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { usePermissions } from "../../hooks/useCompany";
import { formatAccountLabel } from "../../utils/bank";
import { formatCurrency } from "../../utils/currency";

import "../BankAccounts/BankAccounts.css";
import "./Transfers.css";

function getToday() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().split("T")[0];
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

/** Quanto a conta ainda pode enviar: saldo + limite (cheque especial) */
function available(account: AccountWithBalance) {
  return round(account.balance + (account.overdraft_limit || 0));
}

function Transfers() {
  const permissions = usePermissions("contas_bancarias");

  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [date, setDate] = useState(getToday());
  const [value, setValue] = useState(0);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");

  async function load() {
    try {
      setLoading(true);
      setLoadError("");

      const [accountList, transferList] = await Promise.all([
        listAccountsWithBalance("banco"),
        listTransfers()
      ]);

      setAccounts(accountList);
      setTransfers(transferList);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Não foi possível carregar as transferências.");
    } finally {
      setLoading(false);
    }
  }

  // Carrega ao abrir a tela (fora do efeito, para não atualizar a tela dentro dele)
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const accountById = useMemo(
    () => new Map(accounts.map(account => [account.id, account])),
    [accounts]
  );

  // Só transferências entre contas bancárias (as do caixa ficam na tela do Caixa)
  const bankTransfers = useMemo(
    () => transfers.filter(item => accountById.has(item.fromAccountId) && accountById.has(item.toAccountId)),
    [transfers, accountById]
  );

  const from = accountById.get(fromId);
  const to = accountById.get(toId);

  function clearMessages() {
    setFormError("");
    setSuccess("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearMessages();

    if (!from || !to) {
      setFormError("Escolha a conta de origem e a conta de destino.");
      return;
    }

    if (from.id === to.id) {
      setFormError("Escolha contas diferentes para a transferência.");
      return;
    }

    if (!date) {
      setFormError("Informe a data.");
      return;
    }

    if (value <= 0) {
      setFormError("Informe um valor maior que zero.");
      return;
    }

    if (round(value) > available(from)) {
      setFormError(
        `Saldo insuficiente: "${formatAccountLabel(from)}" tem ${formatCurrency(from.balance)}` +
        (from.overdraft_limit > 0 ? ` + ${formatCurrency(from.overdraft_limit)} de limite` : "") +
        `. Dá para transferir até ${formatCurrency(Math.max(available(from), 0))}.`
      );
      return;
    }

    if (round(from.balance - value) < 0) {
      const ok = await appConfirm(
        `"${formatAccountLabel(from)}" vai ficar com saldo de ${formatCurrency(round(from.balance - value))}, usando o limite. Confirmar a transferência?`
      );
      if (!ok) return;
    }

    try {
      setSubmitting(true);

      await transferBetweenAccounts({
        fromAccountId: from.id,
        toAccountId: to.id,
        date,
        value: round(value),
        description: description.trim() || `Transferência de ${formatAccountLabel(from)} para ${formatAccountLabel(to)}`
      });

      setSuccess(`Transferido ${formatCurrency(value)} de ${formatAccountLabel(from)} para ${formatAccountLabel(to)}.`);
      setValue(0);
      setDescription("");
      await load();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Não foi possível fazer a transferência.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUndo(item: TransferRecord) {
    const fromLabel = formatAccountLabel(accountById.get(item.fromAccountId));
    const toLabel = formatAccountLabel(accountById.get(item.toAccountId));

    const ok = await appConfirm(
      `Desfazer a transferência de ${formatCurrency(item.value)} de ${fromLabel} para ${toLabel} (${formatDate(item.date)})?\n\n` +
      "As duas movimentações serão apagadas e os saldos voltam ao que eram. Se ela estava conciliada com o extrato, a linha do extrato volta para \"a conciliar\"."
    );

    if (!ok) return;

    try {
      clearMessages();
      await deleteTransfer(item.id);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível desfazer a transferência.");
    }
  }

  function swap() {
    setFromId(toId);
    setToId(fromId);
    clearMessages();
  }

  return (
    <div className="bank-accounts-page">
      <section className="bank-accounts-header">
        <div>
          <h2>Transferências entre contas</h2>
          <p>
            Passe dinheiro de uma conta bancária para outra. Não conta como receita nem despesa.
            Saque e depósito no caixa ficam na tela do Caixa.
          </p>
        </div>
      </section>

      {loading && <div className="bank-accounts-state">Carregando...</div>}

      {!loading && loadError && (
        <div className="bank-accounts-state bank-accounts-state-error">{loadError}</div>
      )}

      {!loading && !loadError && permissions.canCreate && (
        <section className="bank-accounts-content">
          {accounts.length < 2 ? (
            <div className="bank-accounts-empty">
              <h3>Cadastre pelo menos duas contas bancárias</h3>
              <p>A transferência precisa de uma conta de origem e uma de destino (Financeiro → Controle Bancário).</p>
            </div>
          ) : (
            <form className="bank-account-form" onSubmit={handleSubmit}>
              <div className="transfer-accounts">
                <div className="bank-account-field">
                  <label htmlFor="transfer-from">De (sai o dinheiro)</label>
                  <select
                    id="transfer-from"
                    value={fromId}
                    onChange={event => { setFromId(event.target.value); clearMessages(); }}
                  >
                    <option value="">Selecione a conta de origem</option>
                    {accounts.map(account => (
                      <option key={account.id} value={account.id} disabled={account.id === toId}>
                        {formatAccountLabel(account)} · {formatCurrency(account.balance)}
                      </option>
                    ))}
                  </select>
                  {from && (
                    <small className={round(from.balance - value) < 0 ? "transfer-after transfer-after-negative" : "transfer-after"}>
                      Saldo {formatCurrency(from.balance)} → depois {formatCurrency(round(from.balance - value))}
                      {from.overdraft_limit > 0 && ` · limite ${formatCurrency(from.overdraft_limit)}`}
                    </small>
                  )}
                </div>

                <button
                  type="button"
                  className="transfer-swap"
                  onClick={swap}
                  title="Inverter origem e destino"
                  aria-label="Inverter origem e destino"
                >
                  <ArrowLeftRight size={18} />
                </button>

                <div className="bank-account-field">
                  <label htmlFor="transfer-to">Para (entra o dinheiro)</label>
                  <select
                    id="transfer-to"
                    value={toId}
                    onChange={event => { setToId(event.target.value); clearMessages(); }}
                  >
                    <option value="">Selecione a conta de destino</option>
                    {accounts.map(account => (
                      <option key={account.id} value={account.id} disabled={account.id === fromId}>
                        {formatAccountLabel(account)} · {formatCurrency(account.balance)}
                      </option>
                    ))}
                  </select>
                  {to && (
                    <small className="transfer-after">
                      Saldo {formatCurrency(to.balance)} → depois {formatCurrency(round(to.balance + value))}
                    </small>
                  )}
                </div>
              </div>

              <div className="bank-account-form-grid">
                <div className="bank-account-field">
                  <label htmlFor="transfer-date">Data</label>
                  <input
                    id="transfer-date"
                    type="date"
                    value={date}
                    onChange={event => { setDate(event.target.value); clearMessages(); }}
                    required
                  />
                </div>

                <div className="bank-account-field">
                  <label htmlFor="transfer-value">Valor (R$)</label>
                  <CurrencyInput
                    id="transfer-value"
                    value={value}
                    onChange={newValue => { setValue(newValue); clearMessages(); }}
                    required
                  />
                </div>

                <div className="bank-account-field bank-account-field-full">
                  <label htmlFor="transfer-description">Descrição (opcional)</label>
                  <input
                    id="transfer-description"
                    type="text"
                    value={description}
                    onChange={event => { setDescription(event.target.value); clearMessages(); }}
                    placeholder="Ex.: Reserva para pagamento da folha"
                    maxLength={140}
                  />
                </div>
              </div>

              {formError && <div className="bank-account-form-error">{formError}</div>}
              {success && <div className="transfer-success">{success}</div>}

              <div className="bank-account-form-actions">
                <button
                  type="submit"
                  className="bank-account-button bank-account-button-primary"
                  disabled={submitting}
                >
                  {submitting ? "Transferindo..." : "Transferir"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {!loading && !loadError && (
        <section className="bank-accounts-content">
          <h3 className="transfer-title">Transferências feitas</h3>

          {bankTransfers.length === 0 ? (
            <div className="bank-accounts-empty">
              <p>Nenhuma transferência entre contas bancárias ainda.</p>
            </div>
          ) : (
            <div className="bank-accounts-table-wrapper">
              <table className="bank-accounts-table transfer-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>De → Para</th>
                    <th>Descrição</th>
                    <th className="bank-accounts-value-column">Valor</th>
                    {permissions.canDelete && <th className="bank-accounts-actions-column">Desfazer</th>}
                  </tr>
                </thead>
                <tbody>
                  {bankTransfers.map(item => (
                    <tr key={item.id}>
                      <td>{formatDate(item.date)}</td>
                      <td>
                        <span className="transfer-route">
                          {formatAccountLabel(accountById.get(item.fromAccountId))}
                          <ArrowRight size={14} />
                          {formatAccountLabel(accountById.get(item.toAccountId))}
                        </span>
                      </td>
                      <td className="transfer-description">{item.description}</td>
                      <td className="bank-accounts-value-column"><strong>{formatCurrency(item.value)}</strong></td>
                      {permissions.canDelete && (
                        <td>
                          <div className="bank-accounts-actions">
                            <button
                              type="button"
                              className="bank-accounts-action-button bank-accounts-action-danger"
                              onClick={() => void handleUndo(item)}
                              title="Desfazer transferência"
                              aria-label="Desfazer transferência"
                            >
                              <Undo2 size={16} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default Transfers;
