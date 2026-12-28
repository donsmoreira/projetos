import type { InvoiceSale } from "../../../types/serviceInvoice";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR } from "../../../utils/entryBatch";
import { paymentLabel } from "../../../utils/salePayment";

/** Nota de uma venda do Caixa: mostra a forma de pagamento usada na venda, sem deixar trocar. */
function SalePaymentSummary({ sale }: { sale: InvoiceSale }) {
  const total = sale.payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100;

  return (
    <div className="nfse-pay-plan">
      <div className="nfse-pay-plan-title">Forma de pagamento usada no Caixa · venda nº {sale.number}</div>
      <table>
        <thead>
          <tr>
            <th>Forma</th>
            <th>Vencimentos</th>
            <th className="svc-number">Valor</th>
          </tr>
        </thead>
        <tbody>
          {sale.payments.map(payment => (
            <tr key={payment.id}>
              <td>{paymentLabel({ method: payment.method, brand: payment.card_brand, installments: payment.installments })}</td>
              <td>
                {payment.parcels?.map((parcel, index) => (
                  <div key={index}>{formatDateBR(parcel.due_date)} · {formatCurrency(Number(parcel.amount))}</div>
                )) ?? "—"}
              </td>
              <td className="svc-number">{formatCurrency(payment.amount)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={2}><strong>Total da venda</strong></td>
            <td className="svc-number"><strong>{formatCurrency(total)}</strong></td>
          </tr>
        </tbody>
      </table>
      <small className="arc-hint">
        Este dinheiro já foi lançado pela venda do Caixa. A nota não lança de novo no Contas a Receber.
      </small>
    </div>
  );
}

export default SalePaymentSummary;
