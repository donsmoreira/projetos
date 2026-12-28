import { Plus, Trash2 } from "lucide-react";

import BrandSelect from "../../../components/BrandSelect/BrandSelect";
import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import type { CardKind, CardMachineRate } from "../../../types/cardMachine";
import { MAX_CARD_INSTALLMENTS } from "../../../utils/cardMachine";

/** key: identifica a linha na tela, mesmo ao excluir uma do meio */
export type RateRow = CardMachineRate & { key: string };

type MachineRatesProps = {
  rows: RateRow[];
  onChange: (rows: RateRow[]) => void;
};

const COUNTS = Array.from({ length: MAX_CARD_INSTALLMENTS }, (_, index) => index + 1);

/** Linha nova: continua da última (mesma bandeira, próximas parcelas), para digitar menos. */
function nextRow(last?: RateRow): RateRow {
  const next = last?.kind === "credito" && last.to < MAX_CARD_INSTALLMENTS ? last.to + 1 : 1;

  return {
    key: crypto.randomUUID(),
    brand: last?.brand ?? "",
    kind: "credito",
    from: next,
    to: next,
    rate: 0
  };
}

/** Lista opcional de taxas da máquina: bandeira, tipo, parcelas e taxa. */
function MachineRates({ rows, onChange }: MachineRatesProps) {
  function setRow(key: string, changes: Partial<CardMachineRate>) {
    onChange(rows.map(row => (row.key === key ? { ...row, ...changes } : row)));
  }

  return (
    <section className="machine-rates">
      <div className="machine-rates-header">
        <div>
          <span className="arc-field-label">Taxas por bandeira e parcelas (opcional)</span>
          <small className="arc-hint">Sem taxa cadastrada, a venda entra pelo valor cheio.</small>
        </div>
        <button
          type="button"
          className="arc-button arc-button-secondary"
          onClick={() => onChange([...rows, nextRow(rows.at(-1))])}
        >
          <Plus size={15} /> Adicionar taxa
        </button>
      </div>

      {rows.map((row, index) => (
        <div key={row.key} className="machine-rate" role="group" aria-label={`Taxa ${index + 1}`}>
          <div className="arc-field machine-rate-brand">
            <span className="arc-field-label">Bandeira</span>
            <BrandSelect value={row.brand} onChange={brand => setRow(row.key, { brand })} allLabel="Todas as bandeiras" />
          </div>

          <div className="arc-field">
            <label htmlFor={`rate-kind-${row.key}`}>Tipo</label>
            <select
              id={`rate-kind-${row.key}`}
              value={row.kind}
              onChange={event => setRow(row.key, { kind: event.target.value as CardKind, from: 1, to: 1 })}
            >
              <option value="debito">Débito</option>
              <option value="credito">Crédito</option>
            </select>
          </div>

          <div className="arc-field">
            <label htmlFor={`rate-from-${row.key}`}>De</label>
            <select
              id={`rate-from-${row.key}`}
              value={row.from}
              disabled={row.kind === "debito"}
              onChange={event => {
                const from = Number(event.target.value);
                setRow(row.key, { from, to: Math.max(from, row.to) });
              }}
            >
              {COUNTS.map(count => <option key={count} value={count}>{count}x</option>)}
            </select>
          </div>

          <div className="arc-field">
            <label htmlFor={`rate-to-${row.key}`}>Até</label>
            <select
              id={`rate-to-${row.key}`}
              value={row.to}
              disabled={row.kind === "debito"}
              onChange={event => setRow(row.key, { to: Number(event.target.value) })}
            >
              {COUNTS.filter(count => count >= row.from).map(count => <option key={count} value={count}>{count}x</option>)}
            </select>
          </div>

          <div className="arc-field">
            <label htmlFor={`rate-value-${row.key}`}>Taxa (%)</label>
            <CurrencyInput id={`rate-value-${row.key}`} value={row.rate} onChange={rate => setRow(row.key, { rate })} />
          </div>

          <button
            type="button"
            className="cash-icon-button cash-icon-danger"
            onClick={() => onChange(rows.filter(item => item.key !== row.key))}
            title="Tirar taxa"
            aria-label={`Tirar taxa ${index + 1}`}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </section>
  );
}

export default MachineRates;
