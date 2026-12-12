import { useState } from "react";

import type {
  FormEvent
} from "react";

import {
  createBankAccount,
  updateBankAccount
} from "../../../services/bankAccountsService";

import type {
  BankAccount,
  BankAccountFormData
} from "../../../types/bankAccount";

import {
  BANKS,
  findBank,
  formatBankLabel
} from "../../../constants/banks";

import { cleanBankName } from "../../../utils/bank";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";

// Valor da opção "Outro banco" na lista
const OTHER_BANK = "__outro__";

function roundCents(value: number) {
  return Math.round(value * 100) / 100;
}

type BankAccountFormProps = {
  account: BankAccount | null;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

const emptyForm: BankAccountFormData = {
  name: "",
  bank: "",
  agency: "",
  accountNumber: "",
  initialBalance: 0,
  overdraftLimit: 0
};

/** Dados do formulário para editar uma conta (ou vazio para uma nova). */
function formFromAccount(account: BankAccount | null): { data: BankAccountFormData; isOther: boolean } {
  if (!account) {
    return { data: emptyForm, isOther: false };
  }

  // Contas antigas podem ter o código junto ("748 - Sicredi")
  const savedBank = cleanBankName(account.bank);
  const listedBank = findBank(savedBank);

  return {
    isOther: Boolean(savedBank) && !listedBank,
    data: {
      name: account.name,
      bank: listedBank ?? savedBank,
      agency: account.agency ?? "",
      accountNumber: account.account_number ?? "",
      // Mostra o saldo atual (inicial + movimentações)
      initialBalance:
        "balance" in account
          ? Number((account as BankAccount & { balance?: number }).balance || 0)
          : Number(account.initial_balance || 0),
      overdraftLimit: Number(account.overdraft_limit || 0)
    }
  };
}

function BankAccountForm({
  account,
  onCancel,
  onSaved
}: BankAccountFormProps) {
  const [formData, setFormData] =
    useState<BankAccountFormData>(() => formFromAccount(account).data);

  const [submitting, setSubmitting] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  // true quando o banco não está na lista e é digitado em "Outro banco"
  const [isOtherBank, setIsOtherBank] =
    useState(() => formFromAccount(account).isOther);

  // Outra conta (ou nova) no formulário: começa de novo
  const [formFor, setFormFor] = useState(account?.id ?? null);

  if (formFor !== (account?.id ?? null)) {
    const next = formFromAccount(account);
    setFormFor(account?.id ?? null);
    setFormData(next.data);
    setIsOtherBank(next.isOther);
    setErrorMessage("");
  }

  // Soma das movimentações já lançadas na conta (saldo atual − saldo inicial).
  // O campo mostra o SALDO ATUAL; ao salvar, o saldo inicial é recalculado
  // para que o saldo atual fique exatamente no valor digitado.
  const movements =
    account && "balance" in account
      ? roundCents(Number(account.balance || 0) - Number(account.initial_balance || 0))
      : 0;

  function updateField<
    K extends keyof BankAccountFormData
  >(
    field: K,
    value: BankAccountFormData[K]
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

    const bankName =
      cleanBankName(formData.bank);

    if (!bankName) {
      setErrorMessage(
        isOtherBank
          ? "Digite o nome do banco, sem o código."
          : "Selecione o banco."
      );
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");

      const bank =
        findBank(bankName) ?? bankName;

      const normalizedData: BankAccountFormData = {
        // O nome da conta é o próprio banco
        name: bank,
        bank,
        agency: formData.agency.trim(),
        accountNumber:
          formData.accountNumber.trim(),
        // Saldo atual digitado − movimentações = saldo inicial a gravar
        initialBalance:
          roundCents(Number(formData.initialBalance || 0) - movements),
        overdraftLimit:
          Number(formData.overdraftLimit || 0)
      };

      if (account) {
        await updateBankAccount(
          account.id,
          normalizedData
        );
      } else {
        await createBankAccount(
          normalizedData
        );
      }

      await onSaved();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível salvar a conta bancária.";

      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="bank-account-form"
      onSubmit={handleSubmit}
    >
      <div className="bank-account-form-grid">
        <div className="bank-account-field bank-account-field-full">
          <label htmlFor="bank-account-bank">
            Banco
          </label>

          <select
            id="bank-account-bank"
            value={
              isOtherBank
                ? OTHER_BANK
                : formData.bank
            }
            onChange={event => {
              const choice =
                event.target.value;

              if (choice === OTHER_BANK) {
                setIsOtherBank(true);
                updateField("bank", "");
              } else {
                setIsOtherBank(false);
                updateField("bank", choice);
              }
            }}
            autoFocus
            required
          >
            <option value="">
              Selecione o banco
            </option>

            {BANKS.map(bank => (
              <option
                key={bank.name}
                value={bank.name}
              >
                {formatBankLabel(bank.name)}
              </option>
            ))}

            <option value={OTHER_BANK}>
              Outro banco
            </option>
          </select>
        </div>

        {isOtherBank && (
          <div className="bank-account-field bank-account-field-full">
            <label htmlFor="bank-account-other-bank">
              Nome do banco
            </label>

            <input
              id="bank-account-other-bank"
              type="text"
              value={formData.bank}
              onChange={event =>
                updateField(
                  "bank",
                  event.target.value
                )
              }
              placeholder="Só o nome, sem o código"
              required
            />
          </div>
        )}

        <div className="bank-account-field">
          <label htmlFor="bank-account-agency">
            Agência
          </label>

          <input
            id="bank-account-agency"
            type="text"
            value={formData.agency}
            onChange={event =>
              updateField(
                "agency",
                event.target.value
              )
            }
          />
        </div>

        <div className="bank-account-field">
          <label htmlFor="bank-account-number">
            Número da conta
          </label>

          <input
            id="bank-account-number"
            type="text"
            value={formData.accountNumber}
            onChange={event =>
              updateField(
                "accountNumber",
                event.target.value
              )
            }
          />
        </div>

        <div className="bank-account-field">
          <label htmlFor="bank-account-balance">
            Saldo atual (R$)
          </label>

          <CurrencyInput
            id="bank-account-balance"
            value={formData.initialBalance}
            onChange={value =>
              updateField(
                "initialBalance",
                value
              )
            }
            allowNegative
          />

          <small className="bank-account-hint">
            {account
              ? "Saldo de hoje, já com todas as movimentações. Se alterar, o sistema ajusta para a conta ficar com este valor."
              : "Quanto a conta tem hoje no banco."}
          </small>
        </div>

        <div className="bank-account-field">
          <label htmlFor="bank-account-limit">
            Limite de cheque especial (R$)
          </label>

          <CurrencyInput
            id="bank-account-limit"
            value={formData.overdraftLimit}
            onChange={value =>
              updateField(
                "overdraftLimit",
                value
              )
            }
          />
        </div>
      </div>

      {errorMessage && (
        <div className="bank-account-form-error">
          {errorMessage}
        </div>
      )}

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
          disabled={submitting}
        >
          {submitting
            ? "Salvando..."
            : account
              ? "Salvar alterações"
              : "Cadastrar conta"}
        </button>
      </div>
    </form>
  );
}

export default BankAccountForm;