import {
  useEffect,
  useMemo,
  useState
} from "react";

import type {
  FormEvent
} from "react";

import {
  listAccountsWithBalance
} from "../../../services/bankAccountsService";

import {
  receiveReceivable
} from "../../../services/receivablesService";

import type {
  AccountWithBalance
} from "../../../types/bankAccount";

import AccountOptions, {
  AccountBalanceHint
} from "../../../components/AccountOptions/AccountOptions";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import PartialSettlement from "../../../components/PartialSettlement/PartialSettlement";

import type {
  Receivable,
  ReceivableBankAccount,
  ReceivableReceiptData
} from "../../../types/receivable";

type ReceiptFormProps = {
  receivable: Receivable;
  /** Conta ou caixa que já vem escolhido */
  initialAccountId?: string;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Hoje no horário do aparelho (não em UTC: depois das 21h viraria amanhã) */
function getToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .split("T")[0];
}

function getReceivableTotal(
  receivable: Receivable
) {
  return (
    Number(receivable.original_value || 0) +
    Number(receivable.interest || 0) +
    Number(receivable.penalty || 0)
  );
}

function ReceiptForm({
  receivable,
  initialAccountId = "",
  onCancel,
  onSaved
}: ReceiptFormProps) {
  const receivableTotal = useMemo(
    () => getReceivableTotal(receivable),
    [receivable]
  );

  const [bankAccounts, setBankAccounts] =
    useState<AccountWithBalance[]>([]);

  const [formData, setFormData] =
    useState<ReceivableReceiptData>({
      bankAccountId: receivable.cash_sale_payments?.bank_account_id ?? initialAccountId,
      receiptDate: getToday(),
      receivedValue: receivableTotal,
      receiptNotes: "",
      keepRestOpen: true
    });

  const [loadingAccounts, setLoadingAccounts] =
    useState(true);

  const [submitting, setSubmitting] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  useEffect(() => {
    async function loadAccounts() {
      try {
        setLoadingAccounts(true);
        setErrorMessage("");

        const data =
          await listAccountsWithBalance();

        setBankAccounts(data);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Não foi possível carregar as contas bancárias.";

        setErrorMessage(message);
      } finally {
        setLoadingAccounts(false);
      }
    }

    loadAccounts();
  }, []);

  // Outra conta no formulário: começa de novo. Só a troca de conta reinicia
  // (a lista recarregar não apaga o que a pessoa já digitou).
  const [formFor, setFormFor] = useState(receivable.id);

  if (formFor !== receivable.id) {
    setFormFor(receivable.id);
    setFormData({
      bankAccountId: receivable.cash_sale_payments?.bank_account_id ?? initialAccountId,
      receiptDate: getToday(),
      receivedValue: receivableTotal,
      receiptNotes: "",
      keepRestOpen: true
    });
    setErrorMessage("");
  }

  function updateField<
    K extends keyof ReceivableReceiptData
  >(
    field: K,
    value: ReceivableReceiptData[K]
  ) {
    setFormData(current => ({
      ...current,
      [field]: value
    }));
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!formData.bankAccountId) {
      setErrorMessage(
        "Selecione a conta bancária ou o caixa."
      );
      return;
    }

    if (!formData.receiptDate) {
      setErrorMessage(
        "Informe a data do recebimento."
      );
      return;
    }

    if (
      Number(formData.receivedValue) <= 0
    ) {
      setErrorMessage(
        "Informe um valor recebido maior que zero."
      );
      return;
    }

    // Não recebe mais que o total da conta (o banco de dados também recusa)
    if (
      Math.round(Number(formData.receivedValue) * 100) >
      Math.round(receivableTotal * 100)
    ) {
      setErrorMessage(
        "O valor recebido é maior que o total da conta. Se houve juros ou multa, lance na conta antes de baixar."
      );
      return;
    }

    const selectedAccount =
      bankAccounts.find(
        account =>
          account.id ===
          formData.bankAccountId
      );

    if (!selectedAccount) {
      setErrorMessage(
        "A conta selecionada não foi encontrada."
      );
      return;
    }

    const bankAccount: ReceivableBankAccount = {
      id: selectedAccount.id,
      name: selectedAccount.name,
      bank: selectedAccount.bank,
      account_type: selectedAccount.account_type
    };

    try {
      setSubmitting(true);
      setErrorMessage("");

      await receiveReceivable(
        receivable,
        bankAccount,
        {
          bankAccountId:
            formData.bankAccountId,

          receiptDate:
            formData.receiptDate,

          receivedValue:
            Number(
              formData.receivedValue || 0
            ),

          receiptNotes:
            formData.receiptNotes.trim(),

          keepRestOpen:
            formData.keepRestOpen
        }
      );

      await onSaved();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível registrar o recebimento.";

      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="receipt-form"
      onSubmit={handleSubmit}
    >
      <div className="receipt-summary">
        <span>Conta</span>

        <strong>
          {receivable.description}
        </strong>

        <small>
          {receivable.clients?.name ||
            "Cliente não informado"}
        </small>
      </div>

      <div className="receipt-form-grid">
        <div className="receipt-field receipt-field-full">
          <label htmlFor="receipt-bank-account">
            Receber em (conta bancária ou caixa)
          </label>

          <select
            id="receipt-bank-account"
            value={formData.bankAccountId}
            onChange={event =>
              updateField(
                "bankAccountId",
                event.target.value
              )
            }
            disabled={loadingAccounts}
            required
          >
            <option value="">
              {loadingAccounts
                ? "Carregando contas..."
                : "Selecione a conta ou o caixa"}
            </option>

            <AccountOptions accounts={bankAccounts} />
          </select>

          <AccountBalanceHint
            account={bankAccounts.find(
              account => account.id === formData.bankAccountId
            )}
            value={Number(formData.receivedValue || 0)}
            direction="entrada"
          />
        </div>

        <div className="receipt-field">
          <label htmlFor="receipt-date">
            Data do recebimento
          </label>

          <input
            id="receipt-date"
            type="date"
            value={formData.receiptDate}
            onChange={event =>
              updateField(
                "receiptDate",
                event.target.value
              )
            }
            required
          />
        </div>

        <div className="receipt-field">
          <label htmlFor="receipt-value">
            Valor recebido (R$)
          </label>

          <CurrencyInput
            id="receipt-value"
            value={formData.receivedValue}
            onChange={value =>
              updateField(
                "receivedValue",
                value
              )
            }
            required
          />
        </div>

        <PartialSettlement
          total={receivableTotal}
          value={Number(formData.receivedValue || 0)}
          keepRestOpen={formData.keepRestOpen}
          onChange={value =>
            updateField(
              "keepRestOpen",
              value
            )
          }
          verb="recebido"
        />

        <div className="receipt-field receipt-field-full">
          <label htmlFor="receipt-notes">
            Observações do recebimento
          </label>

          <textarea
            id="receipt-notes"
            value={formData.receiptNotes}
            onChange={event =>
              updateField(
                "receiptNotes",
                event.target.value
              )
            }
            rows={4}
          />
        </div>
      </div>

      {errorMessage && (
        <div className="receipt-form-error">
          {errorMessage}
        </div>
      )}

      <div className="receipt-form-actions">
        <button
          type="button"
          className="receipt-button receipt-button-secondary"
          onClick={onCancel}
          disabled={submitting}
        >
          Cancelar
        </button>

        <button
          type="submit"
          className="receipt-button receipt-button-primary"
          disabled={
            submitting ||
            loadingAccounts
          }
        >
          {submitting
            ? "Registrando..."
            : "Confirmar recebimento"}
        </button>
      </div>
    </form>
  );
}

export default ReceiptForm;