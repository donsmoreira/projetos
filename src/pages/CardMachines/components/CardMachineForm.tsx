import { useState } from "react";
import type { FormEvent } from "react";

import BrandSelect from "../../../components/BrandSelect/BrandSelect";
import BusinessDimensionSelect from "../../../components/BusinessDimensionSelect/BusinessDimensionSelect";
import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { saveCardMachine } from "../../../services/cardMachinesService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine, CardMachineData } from "../../../types/cardMachine";
import { formatAccountLabel } from "../../../utils/bank";

type CardMachineFormProps = {
  /** Vazio: máquina nova */
  machine: CardMachine | null;
  bankAccounts: AccountWithBalance[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Nome, banco, bandeira, centro de lucros, taxas e prazos da máquina. Vale para as próximas vendas. */
function CardMachineForm({ machine, bankAccounts, onCancel, onSaved }: CardMachineFormProps) {
  const [form, setForm] = useState<CardMachineData>(() => machine ?? {
    name: "",
    brand: "",
    bankAccountId: bankAccounts.length === 1 ? bankAccounts[0].id : "",
    profitCenterId: "",
    debitRate: 0,
    debitDays: 1,
    creditRate: 0,
    creditInstallmentRate: 0,
    creditDays: 30
  });
  const [debitDays, setDebitDays] = useState(String(form.debitDays));
  const [creditDays, setCreditDays] = useState(String(form.creditDays));
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function setField<K extends keyof CardMachineData>(field: K, value: CardMachineData[K]) {
    setForm(current => ({ ...current, [field]: value }));
    setErrorMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) {
      return;
    }

    if (!form.name.trim()) {
      setErrorMessage("Digite o nome da máquina.");
      return;
    }

    if (!form.bankAccountId) {
      setErrorMessage("Escolha o banco que recebe desta máquina.");
      return;
    }

    if (!form.brand) {
      setErrorMessage("Escolha a bandeira do cartão.");
      return;
    }

    if ([form.debitRate, form.creditRate, form.creditInstallmentRate].some(rate => rate < 0 || rate >= 100)) {
      setErrorMessage("As taxas precisam ficar entre 0 e 99,99%.");
      return;
    }

    const days = [debitDays, creditDays].map(value => (value.trim() === "" ? NaN : Number(value)));

    if (days.some(value => !Number.isInteger(value) || value < 0 || value > 90)) {
      setErrorMessage("Os prazos precisam ser de 0 a 90 dias.");
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      await saveCardMachine(machine?.id ?? null, {
        ...form,
        name: form.name.trim(),
        debitDays: days[0],
        creditDays: days[1]
      });
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar.");
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="machine-name">Nome da máquina</label>
          <input
            id="machine-name"
            type="text"
            value={form.name}
            onChange={event => setField("name", event.target.value)}
            placeholder="Ex.: Stone do balcão"
            maxLength={60}
            autoFocus
          />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-bank">Banco que recebe</label>
          <select
            id="machine-bank"
            value={form.bankAccountId}
            onChange={event => setField("bankAccountId", event.target.value)}
          >
            <option value="">
              {bankAccounts.length === 0 ? "Nenhuma conta bancária cadastrada" : "Selecione o banco"}
            </option>
            {bankAccounts.map(account => (
              <option key={account.id} value={account.id}>{formatAccountLabel(account)}</option>
            ))}
          </select>
        </div>
        <div className="arc-field">
          <span className="arc-field-label">Bandeira</span>
          <BrandSelect value={form.brand} onChange={brand => setField("brand", brand)} />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-center">Centro de lucros (opcional)</label>
          <BusinessDimensionSelect
            id="machine-center"
            kind="centro_lucro"
            value={form.profitCenterId}
            onChange={id => setField("profitCenterId", id)}
          />
        </div>
        <small className="arc-hint arc-field-full">
          Taxas e prazos abaixo são desta bandeira. Para outra bandeira na mesma máquina, faça outro cadastro.
        </small>
        <div className="arc-field">
          <label htmlFor="machine-debit-rate">Taxa do débito (%)</label>
          <CurrencyInput id="machine-debit-rate" value={form.debitRate} onChange={value => setField("debitRate", value)} />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-debit-days">Débito: recebe em quantos dias</label>
          <input
            id="machine-debit-days"
            type="number"
            min={0}
            max={90}
            value={debitDays}
            onChange={event => {
              setDebitDays(event.target.value);
              setErrorMessage("");
            }}
          />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-credit-rate">Taxa do crédito à vista (%)</label>
          <CurrencyInput id="machine-credit-rate" value={form.creditRate} onChange={value => setField("creditRate", value)} />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-installment-rate">Taxa do crédito parcelado (%)</label>
          <CurrencyInput
            id="machine-installment-rate"
            value={form.creditInstallmentRate}
            onChange={value => setField("creditInstallmentRate", value)}
          />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-credit-days">Crédito: 1ª parcela em quantos dias</label>
          <input
            id="machine-credit-days"
            type="number"
            min={0}
            max={90}
            value={creditDays}
            onChange={event => {
              setCreditDays(event.target.value);
              setErrorMessage("");
            }}
          />
          <small className="arc-hint">As outras parcelas entram de 30 em 30 dias.</small>
        </div>
      </div>

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
          {submitting ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </form>
  );
}

export default CardMachineForm;
