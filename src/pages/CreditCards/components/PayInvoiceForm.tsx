import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { listAccountsWithBalance } from "../../../services/bankAccountsService";
import { payCardInvoice } from "../../../services/cardInvoicesService";
import { formatAccountLabel } from "../../../utils/bank";
import { formatCurrency } from "../../../utils/currency";
import { addMonths, firstInvoice, formatDay, invoiceLabel } from "../../../utils/cardInvoices";
import type { CardInvoice } from "../../../utils/cardInvoices";

import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CreditCard } from "../../../types/creditCard";

type PayInvoiceFormProps = {
  card: CreditCard;
  invoice: CardInvoice;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

function today() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().split("T")[0];
}

/** Baixa da fatura pela conta bancária ou pelo caixa. Pagando só uma parte, o resto vai para a próxima fatura. */
function PayInvoiceForm({ card, invoice, onCancel, onSaved }: PayInvoiceFormProps) {
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [accountId, setAccountId] = useState(card.bank_account_id ?? "");
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [amount, setAmount] = useState(invoice.open);
  const [charges, setCharges] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;

    listAccountsWithBalance()
      .then(data => {
        if (active) {
          setAccounts(data);
          setAccountId(current => current || data[0]?.id || "");
        }
      })
      .catch(() => {
        if (active) {
          setErrorMessage("Não foi possível carregar as contas.");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const account = accounts.find(item => item.id === accountId);
  const balanceAfter = account ? account.balance - amount : null;

  const rest = Math.round((invoice.open - amount) * 100) / 100;
  const isPartial = amount > 0 && rest > 0;
  const notClosed = Boolean(date) && date < invoice.closingDate;

  // Mesma regra do banco: a fatura seguinte ou, se esta está atrasada, a que estava aberta no dia
  const following = addMonths(invoice.month, 1);
  const openThen = date ? firstInvoice(card.closing_day ?? 1, card.due_day ?? 1, date) : following;
  const nextMonth = openThen > following ? openThen : following;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!accountId) {
      setErrorMessage("Escolha de onde sai o dinheiro.");
      return;
    }

    if (amount <= 0) {
      setErrorMessage("Informe quanto vai pagar.");
      return;
    }

    if (rest < 0) {
      setErrorMessage(`O valor é maior do que está em aberto (${formatCurrency(invoice.open)}).`);
      return;
    }

    if (isPartial && notClosed) {
      setErrorMessage(`Esta fatura fecha em ${formatDay(invoice.closingDate)}. O pagamento parcial só pode ser feito a partir desse dia.`);
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      await payCardInvoice({
        cardId: card.id,
        invoiceMonth: invoice.month,
        accountId,
        date,
        notes,
        amount,
        charges: isPartial ? charges : 0
      });
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível pagar a fatura.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="card-pay-summary">
        <span>Fatura de {invoiceLabel(invoice.month)} · vence {formatDay(invoice.dueDate)}</span>
        <strong>{formatCurrency(invoice.open)}</strong>
        {invoice.paid > 0 && <small>Já pago antes: {formatCurrency(invoice.paid)}</small>}
      </div>

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="pay-account">Pagar com</label>
          <select
            id="pay-account"
            value={accountId}
            onChange={event => {
              setAccountId(event.target.value);
              setErrorMessage("");
            }}
            required
          >
            <option value="">Escolha a conta ou o caixa</option>
            {accounts.map(item => (
              <option key={item.id} value={item.id}>
                {item.account_type === "caixa" ? `Caixa: ${item.name}` : formatAccountLabel(item)}
                {` · saldo ${formatCurrency(item.balance)}`}
              </option>
            ))}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="pay-date">Data do pagamento</label>
          <input id="pay-date" type="date" value={date} onChange={event => setDate(event.target.value)} required />
        </div>

        <div className="arc-field">
          <label htmlFor="pay-amount">Quanto vai pagar (R$)</label>
          <CurrencyInput
            id="pay-amount"
            value={amount}
            onChange={value => {
              setAmount(value);
              setErrorMessage("");
            }}
            required
          />
        </div>

        {isPartial && !notClosed && (
          <div className="arc-field">
            <label htmlFor="pay-charges">Juros do banco (opcional)</label>
            <CurrencyInput id="pay-charges" value={charges} onChange={setCharges} />
          </div>
        )}
      </div>

      {isPartial && (
        <small className="arc-hint">
          {notClosed
            ? `Esta fatura fecha em ${formatDay(invoice.closingDate)}. O pagamento parcial só pode ser feito a partir desse dia.`
            : `Faltam ${formatCurrency(rest)}, que vão para a fatura de ${invoiceLabel(nextMonth)}${charges > 0 ? ` com ${formatCurrency(charges)} de juros` : ""}. Se ainda não sabe os juros, lance depois como uma compra.`}
        </small>
      )}

      <div className="arc-field">
        <label htmlFor="pay-notes">Observação (opcional)</label>
        <input id="pay-notes" type="text" value={notes} onChange={event => setNotes(event.target.value)} maxLength={200} />
      </div>

      {balanceAfter !== null && (
        <small className={balanceAfter < 0 ? "account-balance-hint account-balance-hint-danger" : "account-balance-hint"}>
          Saldo de {account?.account_type === "caixa" ? "caixa" : "conta"}: {formatCurrency(account?.balance ?? 0)} → depois: {formatCurrency(balanceAfter)}
        </small>
      )}

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
          {submitting ? "Pagando..." : `Pagar ${formatCurrency(amount)}`}
        </button>
      </div>
    </form>
  );
}

export default PayInvoiceForm;
