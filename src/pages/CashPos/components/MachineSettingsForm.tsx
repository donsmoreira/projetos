import { useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { saveMachineSettings } from "../../../services/cashSalesService";
import type { CardMachineSettings } from "../../../types/cashSale";

type MachineSettingsFormProps = {
  companyId: string;
  settings: CardMachineSettings;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Taxa e prazo da maquininha de cartão. Vale para as próximas vendas. */
function MachineSettingsForm({ companyId, settings, onCancel, onSaved }: MachineSettingsFormProps) {
  const [form, setForm] = useState(settings);
  const [debitDays, setDebitDays] = useState(String(settings.debitDays));
  const [creditDays, setCreditDays] = useState(String(settings.creditDays));
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function setRate(field: "debitRate" | "creditRate" | "creditInstallmentRate", value: number) {
    setForm(current => ({ ...current, [field]: value }));
    setErrorMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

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
      await saveMachineSettings(companyId, { ...form, debitDays: days[0], creditDays: days[1] });
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar.");
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <p className="arc-hint">
        Os números estão no contrato ou no app da sua maquininha. Valem para as próximas vendas.
      </p>

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="machine-debit-rate">Taxa do débito (%)</label>
          <CurrencyInput id="machine-debit-rate" value={form.debitRate} onChange={value => setRate("debitRate", value)} />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-debit-days">Débito: recebe em quantos dias</label>
          <input
            id="machine-debit-days"
            type="number"
            min={0}
            max={90}
            value={debitDays}
            onChange={event => setDebitDays(event.target.value)}
          />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-credit-rate">Taxa do crédito à vista (%)</label>
          <CurrencyInput id="machine-credit-rate" value={form.creditRate} onChange={value => setRate("creditRate", value)} />
        </div>
        <div className="arc-field">
          <label htmlFor="machine-installment-rate">Taxa do crédito parcelado (%)</label>
          <CurrencyInput
            id="machine-installment-rate"
            value={form.creditInstallmentRate}
            onChange={value => setRate("creditInstallmentRate", value)}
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
            onChange={event => setCreditDays(event.target.value)}
          />
          <small className="arc-hint">As outras parcelas entram de 30 em 30 dias.</small>
        </div>
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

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

export default MachineSettingsForm;
