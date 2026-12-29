import { Printer } from "lucide-react";

import Modal from "../../../components/Modal/Modal";
import type { Client } from "../../../types/client";
import type { Company } from "../../../types/company";
import type { ServiceInvoice } from "../../../types/serviceInvoice";
import { emissionProblems } from "../../../utils/nfseCalc";
import { buildInvoicePreview, printInvoicePreview } from "../../../utils/nfsePreview";

type InvoicePreviewModalProps = {
  invoice: ServiceInvoice;
  company: Company;
  client: Client | null;
  onClose: () => void;
};

/** Prévia da nota sem valor fiscal: ver na tela, imprimir ou salvar em PDF para o cliente conferir. */
function InvoicePreviewModal({ invoice, company, client, onClose }: InvoicePreviewModalProps) {
  const html = buildInvoicePreview(invoice, company, client);
  const problems = emissionProblems(invoice, company, client);

  return (
    <Modal title="Prévia da nota" subtitle="No layout do portal nacional, sem valor fiscal. Serve para o cliente conferir antes da emissão." onClose={onClose} width={900}>
      <div className="nfse-preview">
        {problems.length > 0 && (
          <ul className="nfse-warnings">
            <li>Só você vê este aviso. Para emitir, ainda falta: <strong>{problems.join("; ")}</strong>.</li>
          </ul>
        )}

        <iframe title="Prévia da nota de serviço" srcDoc={html} sandbox="allow-same-origin" />

        <small className="arc-hint">Na janela que abrir, escolha "Salvar como PDF" no campo da impressora (Destino).</small>

        <div className="arc-form-actions">
          <button type="button" className="arc-button arc-button-secondary" onClick={onClose}>Fechar</button>
          <button type="button" className="arc-button arc-button-primary" onClick={() => printInvoicePreview(html)}>
            <Printer size={16} /> Salvar em PDF ou imprimir
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default InvoicePreviewModal;
