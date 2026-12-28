import { useState } from "react";

import { CreditCard, Pencil, Plus, Trash2 } from "lucide-react";

import { CARD_BRAND_LOGOS } from "../../../constants/cardBrandLogos";
import { deleteCardMachine } from "../../../services/cardMachinesService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine } from "../../../types/cashSale";
import { formatAccountLabel } from "../../../utils/bank";

import CardMachineForm from "./CardMachineForm";

type CardMachinesProps = {
  machines: CardMachine[];
  bankAccounts: AccountWithBalance[];
  canDelete: boolean;
  /** Atualiza a lista depois de salvar ou excluir */
  onChanged: () => Promise<void> | void;
};

type View =
  | { kind: "list" }
  | { kind: "form"; machine: CardMachine | null }
  | { kind: "delete"; machine: CardMachine };

function formatRate(rate: number) {
  return `${rate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/** Cadastro das maquininhas: lista, incluir, editar e excluir. */
function CardMachines({ machines, bankAccounts, canDelete, onChanged }: CardMachinesProps) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleDelete(machine: CardMachine) {
    try {
      setSubmitting(true);
      setErrorMessage("");
      await deleteCardMachine(machine.id);
      await onChanged();
      setView({ kind: "list" });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível excluir.");
    } finally {
      setSubmitting(false);
    }
  }

  if (view.kind === "form") {
    return (
      <CardMachineForm
        machine={view.machine}
        bankAccounts={bankAccounts}
        onCancel={() => setView({ kind: "list" })}
        onSaved={async () => {
          await onChanged();
          setView({ kind: "list" });
        }}
      />
    );
  }

  if (view.kind === "delete") {
    return (
      <div className="arc-form">
        <p className="arc-hint">
          Excluir a maquininha <strong>{view.machine.name}</strong> ({view.machine.brand})? As vendas já feitas
          continuam como estão.
        </p>

        {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

        <div className="arc-form-actions">
          <button
            type="button"
            className="arc-button arc-button-secondary"
            onClick={() => {
              setErrorMessage("");
              setView({ kind: "list" });
            }}
            disabled={submitting}
          >
            Voltar
          </button>
          <button
            type="button"
            className="arc-button arc-button-primary"
            onClick={() => void handleDelete(view.machine)}
            disabled={submitting}
          >
            {submitting ? "Excluindo..." : "Excluir"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="arc-form">
      {machines.length === 0 && (
        <p className="pos-empty">Nenhuma maquininha cadastrada. Sem ela, a venda no cartão entra sem desconto de taxa.</p>
      )}

      {machines.length > 0 && (
        <ul className="pos-machines">
          {machines.map(machine => (
            <li key={machine.id}>
              {CARD_BRAND_LOGOS[machine.brand]
                ? <img className="pos-brand" src={CARD_BRAND_LOGOS[machine.brand]} alt="" />
                : <span className="pos-brand"><CreditCard size={18} /></span>}
              <span className="pos-machine-name">
                <strong>{machine.name} - {machine.brand}</strong>
                <small>
                  {formatAccountLabel(bankAccounts.find(account => account.id === machine.bankAccountId)) || "Conta não encontrada"}
                </small>
                <small>
                  Débito {formatRate(machine.debitRate)} · À vista {formatRate(machine.creditRate)} · Parcelado{" "}
                  {formatRate(machine.creditInstallmentRate)}
                </small>
              </span>
              <button
                type="button"
                className="cash-icon-button"
                onClick={() => setView({ kind: "form", machine })}
                title="Editar"
                aria-label={`Editar ${machine.name} ${machine.brand}`}
              >
                <Pencil size={14} />
              </button>
              {canDelete && (
                <button
                  type="button"
                  className="cash-icon-button cash-icon-danger"
                  onClick={() => setView({ kind: "delete", machine })}
                  title="Excluir"
                  aria-label={`Excluir ${machine.name} ${machine.brand}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="arc-form-actions">
        <button
          type="button"
          className="arc-button arc-button-primary pos-machine-new"
          onClick={() => setView({ kind: "form", machine: null })}
        >
          <Plus size={15} /> Nova maquininha
        </button>
      </div>
    </div>
  );
}

export default CardMachines;
