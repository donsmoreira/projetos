import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { FileText, Printer } from "lucide-react";

import { listSaleInvoices } from "../../../services/serviceInvoicesService";
import type { CashSale, CashSaleItem } from "../../../types/cashSale";
import type { Company } from "../../../types/company";
import { INVOICE_STATUS_LABELS } from "../../../types/serviceInvoice";
import type { ServiceInvoiceStatus } from "../../../types/serviceInvoice";
import { formatCurrency } from "../../../utils/currency";
import { hasInvoiceSeries } from "../../../utils/nfseCalc";

type SaleDocumentFormProps = {
  sale: CashSale;
  company: Company | undefined;
  canCreateInvoice: boolean;
  /** Imprime o recibo (DAV) */
  onPrint: () => void;
  /** Abre a NFS-e preenchida com um serviço da venda */
  onInvoice: (item: CashSaleItem) => void;
};

/** Depois de finalizar a venda: emitir a NFS-e (uma por serviço) ou a DAV (recibo). */
function SaleDocumentForm({ sale, company, canCreateInvoice, onPrint, onInvoice }: SaleDocumentFormProps) {
  const [invoices, setInvoices] = useState<Map<string, ServiceInvoiceStatus> | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const blocked = !hasInvoiceSeries(company)
    ? "NFS-e bloqueada: a série de emissão não está configurada. Configure em Configurações → Empresas, na parte Nota fiscal de serviço (NFS-e)."
    : !canCreateInvoice
      ? "NFS-e bloqueada: seu usuário não tem permissão para montar notas de serviço."
      : "";

  useEffect(() => {
    let current = true;

    if (blocked) {
      return;
    }

    listSaleInvoices(sale.id)
      .then(rows => {
        if (current) {
          setInvoices(new Map(rows.map(row => [row.sale_item_id, row.status])));
        }
      })
      .catch(error => {
        if (current) {
          setErrorMessage(error instanceof Error ? error.message : "Não foi possível conferir as notas desta venda.");
        }
      });

    return () => {
      current = false;
    };
  }, [sale.id, blocked]);

  const next = invoices ? sale.items.find(item => !invoices.has(item.id)) : undefined;

  return (
    <div className="pos-document">
      <div className="pos-document-total">
        <span>Total <strong>{formatCurrency(sale.total)}</strong></span>
        {sale.change_amount > 0 && <span>Troco <strong>{formatCurrency(sale.change_amount)}</strong></span>}
      </div>

      <p>Qual documento você quer emitir?</p>

      <div className="pos-document-options">
        <button
          type="button"
          onClick={() => next && onInvoice(next)}
          disabled={Boolean(blocked) || !next}
          aria-describedby={blocked ? "pos-document-blocked" : undefined}
        >
          <FileText size={24} />
          <strong>NFS-e</strong>
          <small>Nota fiscal de serviço</small>
        </button>
        <button type="button" onClick={onPrint}>
          <Printer size={24} />
          <strong>DAV</strong>
          <small>Imprime o recibo da venda</small>
        </button>
      </div>

      {blocked && <p id="pos-document-blocked" className="pos-hint">{blocked}</p>}

      {!blocked && invoices && (sale.items.length > 1 || invoices.size > 0) && (
        <>
          <ul>
            {sale.items.map(item => {
              const status = invoices.get(item.id);

              return (
                <li key={item.id}>
                  <span>{item.description} · {formatCurrency(item.total)}</span>
                  {status ? (
                    <span className="pos-document-done">NFS-e: {INVOICE_STATUS_LABELS[status].toLowerCase()}</span>
                  ) : (
                    <button type="button" className="cash-action" onClick={() => onInvoice(item)}>Montar NFS-e</button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="pos-hint">
            {sale.items.length > 1 && "É uma nota para cada serviço. "}
            As notas montadas ficam em <Link to="/servicos/notas">Notas de serviço</Link>.
          </p>
        </>
      )}

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}
    </div>
  );
}

export default SaleDocumentForm;
