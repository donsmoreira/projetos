import { useState } from "react";
import type { FormEvent } from "react";

import BusinessDimensionSelect from "../../../components/BusinessDimensionSelect/BusinessDimensionSelect";
import { saveCardMachine } from "../../../services/cardMachinesService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine, CardMachineData } from "../../../types/cardMachine";
import { formatAccountLabel } from "../../../utils/bank";

import MachineRates from "./MachineRates";
import type { RateRow } from "./MachineRates";

type CardMachineFormProps = {
  /** Vazio: máquina nova */
  machine: CardMachine | null;
  bankAccounts: AccountWithBalance[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Nome, banco, centro de lucros, prazos e, se quiser, as taxas por bandeira. Vale para as próximas vendas. */
function CardMachineForm({ machine, bankAccounts, onCancel, onSaved }: CardMachineFormProps) {
  const [form, setForm] = useState<CardMachineData>(() => machine ?? {
    name: "",
    bankAccountId: bankAccounts.length === 1 ? bankAccounts[0].id : "",
    profitCenterId: "",
    debitDays: 1,
    creditDays: 30,
    rates: []
  });
  const [rates, setRates] = useState<RateRow[]>(() => form.rates.map(rate => ({ ...rate, key: crypto.randomUUID() })));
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

    const badRate = rates.findIndex(({ rate }) => rate <= 0 || rate >= 100);

    if (badRate >= 0) {
      setErrorMessage(`Digite a porcentagem da taxa ${badRate + 1} (até 99,99%) ou tire a linha.`);
      return;
    }

    const repeated = rates.findIndex((rate, index) => rates.slice(0, index).some(other =>
      other.brand === rate.brand && other.kind === rate.kind && rate.from <= other.to && rate.to >= other.from));

    if (repeated >= 0) {
      setErrorMessage(`A taxa ${repeated + 1} repete a bandeira e as parcelas de outra linha.`);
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
        creditDays: days[1],
        rates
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
        <div className="arc-field arc-field-full">
          <label htmlFor="machine-center">Centro de lucros (opcional)</label>
          <BusinessDimensionSelect
            id="machine-center"
            kind="centro_lucro"
            value={form.profitCenterId}
            onChange={id => setField("profitCenterId", id)}
          />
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

      <MachineRates
        rows={rates}
        onChange={rows => {
          setRates(rows);
          setErrorMessage("");
        }}
      />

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
