import { useRef, useState } from "react";
import type { FormEvent } from "react";

import PartialSettlement from "../../../components/PartialSettlement/PartialSettlement";
import { createCashReceipt } from "../../../services/cashReceiptsService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine } from "../../../types/cardMachine";
import type { CashReceiptData, ReceiptMethod } from "../../../types/cashReceipt";
import type { BatchEntry } from "../../../types/entryBatch";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR, toCents } from "../../../utils/entryBatch";

import { draftToPayment, emptyDraft, validateDraft } from "./paymentDraft";
import type { PaymentDraft } from "./paymentDraft";
import PaymentFields from "./PaymentFields";

type ReceiveCreditFormProps = {
  cash: AccountWithBalance;
  /** Contas marcadas, todas do mesmo cliente */
  entries: BatchEntry[];
  bankAccounts: AccountWithBalance[];
  machines: CardMachine[];
  onSaved: () => Promise<void> | void;
};

/** Receber crediário: a forma de pagamento das contas marcadas, igual à da venda. */
function ReceiveCreditForm({ cash, entries, bankAccounts, machines, onSaved }: ReceiveCreditFormProps) {
  const [draft, setDraft] = useState<PaymentDraft>(() =>
    emptyDraft(bankAccounts.length === 1 ? bankAccounts[0].id : ""));
  const [keepRestOpen, setKeepRestOpen] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Clique duplo: a segunda chamada para aqui
  const sending = useRef(false);

  // Código da tentativa: o mesmo recebimento enviado de novo não duplica
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  const total = entries.reduce((sum, entry) => sum + toCents(entry.total), 0);
  const cents = draft.amount === null ? total : toCents(draft.amount);

  function validate() {
    if (cents <= 0) {
      return "Informe um valor maior que zero.";
    }

    if (cents > total) {
      return `O valor é maior que o total das contas (${formatCurrency(total / 100)}). Se houve juros ou multa, lance na conta antes.`;
    }

    if (draft.tab === "cartao" && machines.length === 0) {
      return "Cadastre a maquininha em Gestão Bancária para receber no cartão.";
    }

    return validateDraft(draft, cents, machines, true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending.current) {
      return;
    }

    const problem = validate();

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    const payment = draftToPayment(draft, cents, machines);
    const data: CashReceiptData = {
      cashAccountId: cash.id,
      receivableIds: entries.map(entry => entry.id),
      expectedTotal: total / 100,
      value: payment.amount,
      method: payment.method as ReceiptMethod,
      keepRestOpen,
      received: payment.received,
      bankAccountId: payment.bankAccountId,
      cardMachineId: payment.cardMachineId,
      cardBrand: payment.cardBrand,
      installments: payment.installments
    };
    const payload = JSON.stringify(data);

    if (attempt.current?.payload !== payload) {
      attempt.current = { payload, id: crypto.randomUUID() };
    }

    try {
      sending.current = true;
      setSubmitting(true);
      setErrorMessage("");
      await createCashReceipt(attempt.current.id, data);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível registrar o recebimento.");
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <form className="pos-receive" onSubmit={handleSubmit}>
      <ul>
        {entries.map(entry => (
          <li key={entry.id}>
            <span>
              {entry.description}
              <small>Vencimento {formatDateBR(entry.dueDate)}</small>
            </span>
            <strong>{formatCurrency(entry.total)}</strong>
          </li>
        ))}
      </ul>

      <div className="pos-total">
        <span>Total</span>
        <strong>{formatCurrency(total / 100)}</strong>
      </div>

      <PaymentFields
        draft={draft}
        cents={cents}
        bankAccounts={bankAccounts}
        machines={machines}
        usedTabs={[]}
        isReceipt
        onChange={changes => {
          setErrorMessage("");
          setDraft(current => ({ ...current, ...changes }));
        }}
      />

      <PartialSettlement
        total={total / 100}
        value={cents / 100}
        keepRestOpen={keepRestOpen}
        onChange={setKeepRestOpen}
        verb="recebido"
      />

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

      <button type="submit" className="pos-finish" disabled={submitting}>
        {submitting ? "RECEBENDO..." : `RECEBER ${formatCurrency(cents / 100)}`}
      </button>
    </form>
  );
}

export default ReceiveCreditForm;
