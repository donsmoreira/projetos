import { useState } from "react";
import type { FormEvent } from "react";

import type { PrintFormat } from "../../../utils/printPage";

import PrintFormatSelect from "./PrintFormatSelect";

type PrintClosingFormProps = {
  onCancel: () => void;
  onPrint: (format: PrintFormat) => Promise<void>;
};

/** Imprimir de novo um fechamento já feito. */
function PrintClosingForm({ onCancel, onPrint }: PrintClosingFormProps) {
  const [format, setFormat] = useState<PrintFormat>("80mm");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    try {
      setSubmitting(true);
      setErrorMessage("");
      await onPrint(format);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível imprimir o fechamento.");
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-field">
        <label htmlFor="print-closing-format">Formato do papel</label>
        <PrintFormatSelect id="print-closing-format" value={format} onChange={setFormat} />
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
          {submitting ? "Preparando..." : "Imprimir"}
        </button>
      </div>
    </form>
  );
}

export default PrintClosingForm;
