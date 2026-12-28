import { useState } from "react";

import { FileText, Printer } from "lucide-react";

import type { CashSale } from "../../../types/cashSale";
import type { Client } from "../../../types/client";
import type { Company } from "../../../types/company";
import { formatCurrency } from "../../../utils/currency";
import { hasInvoiceSeries, providerMissing, takerMissing } from "../../../utils/nfseCalc";

type SaleDocumentFormProps = {
  sale: CashSale;
  client: Client | null;
  company: Company | undefined;
  /** Imprime o recibo (DAV) */
  onPrint: () => void;
};

/** Depois de finalizar a venda: emitir a NFS-e ou a DAV (recibo). */
function SaleDocumentForm({ sale, client, company, onPrint }: SaleDocumentFormProps) {
  const [problems, setProblems] = useState<string[] | null>(null);
  const canInvoice = hasInvoiceSeries(company);

  // A nota não vira rascunho aqui: ao ser autorizada ela lança no Contas a Receber,
  // e o dinheiro desta venda já entrou pelo caixa.
  function handleInvoice() {
    setProblems([
      ...providerMissing(company).map(item => `Empresa: ${item}`),
      ...takerMissing(client)
        .filter(item => !item.startsWith("e-mail"))
        .map(item => `Cliente: ${item}`)
    ]);
  }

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
          onClick={handleInvoice}
          disabled={!canInvoice}
          aria-describedby={canInvoice ? undefined : "pos-document-blocked"}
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

      {!canInvoice && (
        <p id="pos-document-blocked" className="pos-hint">
          NFS-e bloqueada: a série de emissão não está configurada. Configure em Configurações → Empresas, na parte
          Nota fiscal de serviço (NFS-e).
        </p>
      )}

      {problems && (
        <div className="arc-form-error" role="alert">
          {problems.length > 0 ? (
            <>
              <strong>A NFS-e não foi emitida. Falta preencher:</strong>
              <ul>{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
            </>
          ) : (
            <strong>A NFS-e não foi emitida: o sistema ainda não está ligado a um emissor de notas.</strong>
          )}
          A venda está salva. Você pode emitir a DAV.
        </div>
      )}
    </div>
  );
}

export default SaleDocumentForm;
