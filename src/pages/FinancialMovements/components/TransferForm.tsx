import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight } from "lucide-react";

import { transferBetweenAccounts } from "../../../services/bankAccountsService";
import type { AccountWithBalance } from "../../../types/bankAccount";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { appConfirm } from "../../../components/Dialog/dialog";
import { formatAccountLabel } from "../../../utils/bank";
import { formatCurrency } from "../../../utils/currency";

export type TransferKind =
  | "banco_banco"
  | "banco_caixa"
  | "caixa_banco";

const KINDS: { value: TransferKind; label: string; hint: string }[] = [
  { value: "banco_banco", label: "Entre contas bancárias", hint: "De um banco para outro banco." },
  { value: "banco_caixa", label: "Entre banco → caixa", hint: "Saque: o dinheiro sai do banco e entra no caixa físico." },
  { value: "caixa_banco", label: "Entre caixa → banco", hint: "Depósito: o dinheiro sai do caixa físico e entra no banco." }
];

type TransferFormProps = {
  accounts: AccountWithBalance[];
  /** Caixas de operação com turno aberto */
  openCashIds: Set<string>;
  onCancel: () => void;
  onSaved: (message: string) => Promise<void> | void;
};

function getToday() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().split("T")[0];
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function TransferForm({ accounts, openCashIds, onCancel, onSaved }: TransferFormProps) {
  const [kind, setKind] = useState<TransferKind>("banco_banco");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [date, setDate] = useState(getToday());
  const [value, setValue] = useState(0);
  const [description, setDescription] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const banks = accounts.filter(account => account.account_type === "banco");
  const cashes = accounts.filter(account => account.account_type === "caixa");

  const fromList = kind === "caixa_banco" ? cashes : banks;
  const toList = kind === "banco_caixa" ? cashes : banks;

  const from = fromList.find(account => account.id === fromId);
  const to = toList.find(account => account.id === toId);

  // Banco pode usar o limite (cheque especial); caixa físico não fica negativo
  const fromLimit = from?.account_type === "banco" ? from.overdraft_limit || 0 : 0;
  const fromAvailable = from ? round(from.balance + fromLimit) : 0;

  function isClosedCash(account: AccountWithBalance) {
    return account.account_type === "caixa" && account.cash_role === "operacao" && !openCashIds.has(account.id);
  }

  function accountOption(account: AccountWithBalance, disabled: boolean) {
    const closed = isClosedCash(account);
    return (
      <option key={account.id} value={account.id} disabled={disabled || closed}>
        {formatAccountLabel(account)} · {formatCurrency(account.balance)}{closed ? " · caixa fechado" : ""}
      </option>
    );
  }

  function changeKind(next: TransferKind) {
    setKind(next);
    setFromId("");
    setToId("");
    setErrorMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");

    if (!from || !to) {
      setErrorMessage("Escolha a conta de origem e a de destino.");
      return;
    }

    if (from.id === to.id) {
      setErrorMessage("Escolha contas diferentes para a transferência.");
      return;
    }

    if (!date) {
      setErrorMessage("Informe a data.");
      return;
    }

    if (value <= 0) {
      setErrorMessage("Informe um valor maior que zero.");
      return;
    }

    if (round(value) > fromAvailable) {
      setErrorMessage(
        `Saldo insuficiente: "${formatAccountLabel(from)}" tem ${formatCurrency(from.balance)}` +
        (fromLimit > 0 ? ` + ${formatCurrency(fromLimit)} de limite` : "") +
        `. Dá para transferir até ${formatCurrency(Math.max(fromAvailable, 0))}.`
      );
      return;
    }

    if (round(from.balance - value) < 0) {
      const ok = await appConfirm(
        `"${formatAccountLabel(from)}" vai ficar com saldo de ${formatCurrency(round(from.balance - value))}, usando o limite. Confirmar a transferência?`
      );
      if (!ok) return;
    }

    const defaultDescription =
      kind === "banco_caixa"
        ? `Saque de ${formatAccountLabel(from)} para ${to.name}`
        : kind === "caixa_banco"
          ? `Depósito de ${from.name} em ${formatAccountLabel(to)}`
          : `Transferência de ${formatAccountLabel(from)} para ${formatAccountLabel(to)}`;

    try {
      setSubmitting(true);

      await transferBetweenAccounts({
        fromAccountId: from.id,
        toAccountId: to.id,
        date,
        value: round(value),
        description: description.trim() || defaultDescription,
        documentNumber
      });

      await onSaved(`Transferido ${formatCurrency(value)} de ${formatAccountLabel(from)} para ${formatAccountLabel(to)}.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível fazer a transferência.");
    } finally {
      setSubmitting(false);
    }
  }

  const needsBanks = kind === "banco_banco" ? banks.length < 2 : banks.length === 0;
  const needsCash = kind !== "banco_banco" && cashes.length === 0;

  return (
    <form className="bank-account-form" onSubmit={handleSubmit}>
      <div className="bank-account-field">
        <label>A transferência é entre:</label>

        <div className="movement-kinds" role="radiogroup" aria-label="A transferência é entre">
          {KINDS.map((option, index) => (
            <label
              key={option.value}
              className={kind === option.value ? "movement-kind is-selected" : "movement-kind"}
            >
              <input
                type="radio"
                name="transfer-kind"
                value={option.value}
                checked={kind === option.value}
                onChange={() => changeKind(option.value)}
              />
              <span>
                <strong>{index + 1} - {option.label}</strong>
                <small>{option.hint}</small>
              </span>
            </label>
          ))}
        </div>
      </div>

      {needsBanks || needsCash ? (
        <div className="bank-account-form-error">
          {needsBanks && kind === "banco_banco" && "Cadastre pelo menos duas contas bancárias (Gestão Bancária → Cadastro de bancos)."}
          {needsBanks && kind !== "banco_banco" && "Cadastre uma conta bancária (Gestão Bancária → Cadastro de bancos)."}
          {!needsBanks && needsCash && "Cadastre um caixa (Caixa → Cadastro de caixas)."}
        </div>
      ) : (
        <>
          <div className="movement-accounts">
            <div className="bank-account-field">
              <label htmlFor="transfer-from">
                De ({kind === "caixa_banco" ? "caixa" : "banco"} · sai o dinheiro)
              </label>
              <select
                id="transfer-from"
                value={fromId}
                onChange={event => { setFromId(event.target.value); setErrorMessage(""); }}
              >
                <option value="">Selecione</option>
                {fromList.map(account => accountOption(account, account.id === toId))}
              </select>
              {from && (
                <small className={round(from.balance - value) < 0 ? "movement-after movement-after-negative" : "movement-after"}>
                  Saldo {formatCurrency(from.balance)} → depois {formatCurrency(round(from.balance - value))}
                  {fromLimit > 0 && ` · limite ${formatCurrency(fromLimit)}`}
                </small>
              )}
            </div>

            <ArrowRight className="movement-arrow" size={20} />

            <div className="bank-account-field">
              <label htmlFor="transfer-to">
                Para ({kind === "banco_caixa" ? "caixa" : "banco"} · entra o dinheiro)
              </label>
              <select
                id="transfer-to"
                value={toId}
                onChange={event => { setToId(event.target.value); setErrorMessage(""); }}
              >
                <option value="">Selecione</option>
                {toList.map(account => accountOption(account, account.id === fromId))}
              </select>
              {to && (
                <small className="movement-after">
                  Saldo {formatCurrency(to.balance)} → depois {formatCurrency(round(to.balance + value))}
                </small>
              )}
            </div>
          </div>

          {kind !== "banco_banco" && cashes.some(isClosedCash) && (
            <small className="bank-account-hint">
              Caixa de operação só recebe ou envia dinheiro com o turno aberto (abra na tela do Caixa).
            </small>
          )}

          <div className="bank-account-form-grid">
            <div className="bank-account-field">
              <label htmlFor="transfer-date">Data</label>
              <input
                id="transfer-date"
                type="date"
                value={date}
                onChange={event => { setDate(event.target.value); setErrorMessage(""); }}
                required
              />
            </div>

            <div className="bank-account-field">
              <label htmlFor="transfer-value">Valor (R$)</label>
              <CurrencyInput
                id="transfer-value"
                value={value}
                onChange={newValue => { setValue(newValue); setErrorMessage(""); }}
                required
              />
            </div>

            <div className="bank-account-field">
              <label htmlFor="transfer-document">Nº do documento (opcional)</label>
              <input
                id="transfer-document"
                type="text"
                value={documentNumber}
                onChange={event => { setDocumentNumber(event.target.value); setErrorMessage(""); }}
                placeholder="Comprovante, recibo"
                maxLength={60}
              />
            </div>

            <div className="bank-account-field">
              <label htmlFor="transfer-description">Descrição (opcional)</label>
              <input
                id="transfer-description"
                type="text"
                value={description}
                onChange={event => { setDescription(event.target.value); setErrorMessage(""); }}
                placeholder={
                  kind === "banco_caixa"
                    ? "Ex.: Saque para troco"
                    : kind === "caixa_banco"
                      ? "Ex.: Depósito do movimento do dia"
                      : "Ex.: Reserva para pagamento da folha"
                }
                maxLength={140}
              />
            </div>
          </div>
        </>
      )}

      {errorMessage && <div className="bank-account-form-error">{errorMessage}</div>}

      <div className="bank-account-form-actions">
        <button
          type="button"
          className="bank-account-button bank-account-button-secondary"
          onClick={onCancel}
          disabled={submitting}
        >
          Cancelar
        </button>

        <button
          type="submit"
          className="bank-account-button bank-account-button-primary"
          disabled={submitting || needsBanks || needsCash}
        >
          {submitting ? "Transferindo..." : "Transferir"}
        </button>
      </div>
    </form>
  );
}

export default TransferForm;
