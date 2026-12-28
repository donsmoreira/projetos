import { Ban } from "lucide-react";

import type { CashSale, SalePaymentMethod } from "../../../types/cashSale";
import { formatCurrency } from "../../../utils/currency";

const METHOD_LABELS: Record<SalePaymentMethod, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Cartão de débito",
  credito: "Cartão de crédito",
  crediario: "Crediário"
};

type SalesTableProps = {
  sales: CashSale[];
  /** Sem esta função a tabela é só leitura */
  onCancel?: (sale: CashSale) => void;
};

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** Vendas do Caixa. Usada na tela Caixa (com cancelar) e no Controle de caixa (só leitura). */
function SalesTable({ sales, onCancel }: SalesTableProps) {
  return (
    <div className="cash-table-wrapper">
      <table className="cash-table">
        <thead>
          <tr>
            <th>Data</th>
            <th>Nº</th>
            <th>Cliente e serviços</th>
            <th className="is-number">Total</th>
            <th>Parcelas</th>
            <th>Pagamento</th>
            <th>Status</th>
            {onCancel && <th aria-label="Ações" />}
          </tr>
        </thead>

        <tbody>
          {sales.map(sale => {
            const services = sale.items.map(item => `${item.quantity}x ${item.description}`).join(", ");
            const canceled = sale.status === "cancelada";

            return (
              <tr key={sale.id}>
                <td>{formatDateTime(sale.created_at)}</td>
                <td>{sale.number}</td>
                <td className="cash-table-description" title={services}>
                  <strong>{sale.client_name ?? "Consumidor final"}</strong>
                  <small className="cash-table-sub">{services}</small>
                </td>
                <td className="is-number">
                  <strong>{formatCurrency(sale.total)}</strong>
                  {sale.discount > 0 && (
                    <small className="cash-table-sub">desconto {formatCurrency(sale.discount)}</small>
                  )}
                </td>
                <td>{sale.installments > 1 ? `${sale.installments}x` : "Única"}</td>
                <td>
                  {METHOD_LABELS[sale.payment_method]}
                  {sale.card_brand ? ` ${sale.card_brand}` : ""}
                  {sale.card_machine_name && (
                    <small className="cash-table-sub">{sale.card_machine_name}</small>
                  )}
                  {sale.fee_amount > 0 && (
                    <small className="cash-table-sub">
                      taxa {formatCurrency(sale.fee_amount)} · líquido {formatCurrency(sale.net_amount)}
                    </small>
                  )}
                </td>
                <td title={sale.cancel_reason ? `Motivo: ${sale.cancel_reason}` : undefined}>
                  <span className={`cash-status ${canceled ? "is-canceled" : "is-open"}`}>
                    {canceled ? "Cancelada" : "Finalizada"}
                  </span>
                </td>
                {onCancel && (
                  <td className="cash-table-actions">
                    {!canceled && (
                      <button
                        type="button"
                        className="cash-icon-button cash-icon-danger"
                        onClick={() => onCancel(sale)}
                        title="Cancelar venda"
                        aria-label={`Cancelar a venda ${sale.number}`}
                      >
                        <Ban size={14} />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default SalesTable;
