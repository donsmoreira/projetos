import {
  CircleDollarSign,
  Pencil,
  RotateCcw,
  Trash2,
  Undo2
} from "lucide-react";

import EntryDimensions from "../../../components/EntryDimensions/EntryDimensions";
import type { BusinessDimension } from "../../../types/businessDimension";
import { isOverdue } from "../../../utils/entryFilters";
import "../../../components/EntryFilters/EntryFiltersBar.css";

import type {
  Receivable
} from "../../../types/receivable";

type ReceivableTableProps = {
  receivables: Receivable[];
  /** Para mostrar os nomes do centro e da unidade */
  dimensions: BusinessDimension[];
  onEdit?: (receivable: Receivable) => void;
  onDelete?: (receivable: Receivable) => void;
  onReceive?: (receivable: Receivable) => void;
  onReverse?: (receivable: Receivable) => void;
  onUndoRenegotiation?: (receivable: Receivable) => void;
  /** Marcação para baixa em lote / renegociação (só contas pendentes) */
  selectedIds?: Set<string>;
  onToggleSelect?: (receivable: Receivable) => void;
  onToggleAll?: (checked: boolean) => void;
};

const STATUS_LABEL: Record<Receivable["status"], string> = {
  pendente: "Pendente",
  recebido: "Recebido",
  renegociada: "Renegociada"
};

function formatCurrency(value: number) {
  return Number(value || 0).toLocaleString(
    "pt-BR",
    {
      style: "currency",
      currency: "BRL"
    }
  );
}

function formatDate(value: string | null) {
  if (!value) {
    return "—";
  }

  const [year, month, day] =
    value.split("-");

  if (!year || !month || !day) {
    return value;
  }

  return `${day}/${month}/${year}`;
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

function ReceivableTable({
  receivables,
  dimensions,
  onEdit,
  onDelete,
  onReceive,
  onReverse,
  onUndoRenegotiation,
  selectedIds,
  onToggleSelect,
  onToggleAll
}: ReceivableTableProps) {
  const pendingCount = receivables.filter(receivable => receivable.status === "pendente").length;
  const selectedCount = receivables.filter(receivable => selectedIds?.has(receivable.id)).length;
  const allSelected = pendingCount > 0 && selectedCount === pendingCount;

  if (receivables.length === 0) {
    return (
      <div className="receivables-empty">
        <h3>Nenhuma conta encontrada</h3>

        <p>
          Cadastre uma conta ou altere os filtros da pesquisa.
        </p>
      </div>
    );
  }

  return (
    <div className="receivables-table-wrapper">
      <table className="receivables-table">
        <thead>
          <tr>
            {onToggleSelect && (
              <th className="entry-select-cell">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={pendingCount === 0}
                  onChange={event => onToggleAll?.(event.target.checked)}
                  title="Marcar todas as pendentes da lista"
                  aria-label="Marcar todas as contas pendentes da lista"
                />
              </th>
            )}
            {/* Ordem combinada: datas, Nº doc., cliente, valor, parcela, conta gerencial, status */}
            <th>Emissão</th>
            <th>Vencimento</th>
            <th>Nº doc.</th>
            <th>Cliente e descrição</th>

            <th className="receivables-value-column">
              Total
            </th>

            <th>Parcela</th>
            <th>Conta gerencial</th>
            <th>Status</th>

            <th className="receivables-actions-column">
              Ações
            </th>
          </tr>
        </thead>

        <tbody>
          {receivables.map(receivable => {
            const isPending =
              receivable.status === "pendente";

            return (
              <tr key={receivable.id}>
                {onToggleSelect && (
                  <td className="entry-select-cell">
                    {isPending && (
                      <input
                        type="checkbox"
                        checked={selectedIds?.has(receivable.id) ?? false}
                        onChange={() => onToggleSelect(receivable)}
                        aria-label={`Marcar ${receivable.description}`}
                      />
                    )}
                  </td>
                )}
                <td>{formatDate(receivable.issue_date)}</td>

                <td>{formatDate(receivable.due_date)}</td>

                <td className="entry-document">
                  {receivable.document_number || "—"}
                  {receivable.is_boleto && <span className="entry-boleto-tag">boleto</span>}
                </td>

                <td className="entry-party">
                  <strong>
                    {receivable.clients?.name ||
                      (receivable.sale_id ? "Consumidor final" : "Cliente não informado")}
                  </strong>
                  <small>{receivable.description}</small>
                </td>

                <td className="receivables-value">
                  {formatCurrency(
                    getReceivableTotal(
                      receivable
                    )
                  )}
                </td>

                <td>
                  {receivable.installment_count > 1
                    ? receivable.contract
                      ? `Contrato ${receivable.installment_index}/${receivable.installment_count}`
                      : `${receivable.installment_index}/${receivable.installment_count}`
                    : "Única"}
                </td>

                <td>
                  {receivable.category || "—"}
                  <EntryDimensions
                    dimensions={dimensions}
                    ids={[receivable.profit_center_id, receivable.business_unit_id]}
                  />
                </td>

                <td>
                  <span
                    className={`receivables-status receivables-status-${isOverdue(receivable) ? "vencida" : receivable.status}`}
                  >
                    {isOverdue(receivable) ? "Vencida" : STATUS_LABEL[receivable.status] ?? receivable.status}
                  </span>
                </td>

                <td className="receivables-actions">
                  {isPending ? (
                    <>
                      <>{onReceive && (
<button
                        type="button"
                        className="receivables-action-button receivables-action-receive"
                        onClick={() =>
                          onReceive(receivable)
                        }
                        title="Registrar recebimento"
                        aria-label={`Receber ${receivable.description}`}
                      >
                        <CircleDollarSign
                          size={16}
                        />
                      </button>
)}</>

                      {/* Conta de venda ou de recebimento no cartão: muda só cancelando a venda ou estornando */}
                      <>{onEdit && !receivable.sale_id && !receivable.card_receipt_id && (
<button
                        type="button"
                        className="receivables-action-button"
                        onClick={() =>
                          onEdit(receivable)
                        }
                        title="Editar conta"
                        aria-label={`Editar ${receivable.description}`}
                      >
                        <Pencil size={16} />
                      </button>
)}</>

                      <>{onDelete && !receivable.sale_id && !receivable.card_receipt_id && (
<button
                        type="button"
                        className="receivables-action-button receivables-action-danger"
                        onClick={() =>
                          onDelete(receivable)
                        }
                        title="Excluir conta"
                        aria-label={`Excluir ${receivable.description}`}
                      >
                        <Trash2 size={16} />
                      </button>
)}</>
                    </>
                  ) : receivable.status === "renegociada" ? (
                    <>{onUndoRenegotiation && receivable.renegotiation_id && (
<button
                      type="button"
                      className="receivables-action-button receivables-action-reverse"
                      onClick={() =>
                        onUndoRenegotiation(receivable)
                      }
                      title="Desfazer renegociação"
                      aria-label={`Desfazer renegociação de ${receivable.description}`}
                    >
                      <Undo2 size={16} />
                    </button>
)}</>
                  ) : (
                    <>{onReverse && (
<button
                      type="button"
                      className="receivables-action-button receivables-action-reverse"
                      onClick={() =>
                        onReverse(receivable)
                      }
                      title="Estornar recebimento"
                      aria-label={`Estornar ${receivable.description}`}
                    >
                      <RotateCcw size={16} />
                    </button>
)}</>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default ReceivableTable;