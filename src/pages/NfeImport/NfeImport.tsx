import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Eye, FileUp, Undo2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import ReportButtons from "../../components/ReportButtons/ReportButtons";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { listProducts } from "../../services/productsService";
import { listPurchaseInvoices, undoPurchaseInvoice } from "../../services/stockService";
import { listSuppliers } from "../../services/suppliersService";
import type { Product } from "../../types/product";
import type { PurchaseInvoice } from "../../types/stock";
import type { Supplier } from "../../types/supplier";
import { formatCurrency } from "../../utils/currency";
import { addMonthsClamped, formatDateBR, todayISO } from "../../utils/entryBatch";
import type { ReportDocument } from "../../utils/printReport";
import { formatQuantity } from "../../utils/quantity";

import NfeImportForm from "./components/NfeImportForm";

import "../Services/Services.css";
import "../Products/Products.css";

/** PRODUTOS → Importação de NF-e */
function NfeImport() {
  const permissions = usePermissions("importacao_nfe");
  const { active } = useCompany();

  const [startDate, setStartDate] = useState(() => addMonthsClamped(todayISO(), -1));
  const [endDate, setEndDate] = useState(todayISO);
  const [search, setSearch] = useState("");

  const [invoices, setInvoices] = useState<PurchaseInvoice[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [listsReady, setListsReady] = useState(false);
  const [loadedFilters, setLoadedFilters] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [importing, setImporting] = useState(false);
  const [viewing, setViewing] = useState<PurchaseInvoice | null>(null);

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters({ startDate, endDate, search });
  const applied = searchFilters.applied;
  const invalidPeriod = !applied.startDate || !applied.endDate || applied.startDate > applied.endDate;

  // Só a última busca vale, mesmo que uma antiga responda depois
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;

    if (invalidPeriod) {
      return;
    }

    try {
      const data = await listPurchaseInvoices(applied.startDate, applied.endDate);

      if (current === request.current) {
        setInvoices(data);
        setLoadedFilters(applied);
        setErrorMessage("");
      }
    } catch (error) {
      if (current === request.current) {
        setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar as notas.");
      }
    } finally {
      if (current === request.current) {
        setLoading(false);
      }
    }
  }, [applied, invalidPeriod]);

  const loadLists = useCallback(async () => {
    try {
      const [productRows, supplierRows] = await Promise.all([listProducts(), listSuppliers()]);
      setProducts(productRows);
      setSuppliers(supplierRows);
      setListsReady(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os produtos.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadLists(), 0);
    return () => window.clearTimeout(timer);
  }, [loadLists]);

  const visible = useMemo(() => {
    const term = applied.search.trim().toLowerCase();

    return invalidPeriod ? [] : invoices.filter(invoice =>
      !term || `${invoice.number} ${invoice.supplier_name} ${invoice.access_key}`.toLowerCase().includes(term));
  }, [invoices, applied, invalidPeriod]);

  const total = visible.reduce((sum, invoice) => sum + Math.round(invoice.total * 100), 0) / 100;

  async function handleUndo(invoice: PurchaseInvoice) {
    if (!(await appConfirm(
      `Desfazer a importação da NF-e nº ${invoice.number} de "${invoice.supplier_name}"? Os itens saem do estoque e as parcelas desta nota saem do Contas a Pagar. Os produtos cadastrados continuam.`
    ))) {
      return;
    }

    try {
      await undoPurchaseInvoice(invoice.id);
      await Promise.all([load(), loadLists()]);
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível desfazer a importação.");
    }
  }

  function getReport(): ReportDocument | null {
    const company = active?.company;

    return company ? {
      company,
      title: "Relatório de NF-e importadas",
      filters: [
        ["Entrada", `${formatDateBR(applied.startDate)} a ${formatDateBR(applied.endDate)}`],
        ...(applied.search.trim() ? [["Busca", applied.search.trim()] as [string, string]] : [])
      ],
      summary: [["Notas", String(visible.length)], ["Total", formatCurrency(total)]],
      columns: [
        { label: "Entrada" },
        { label: "Emissão" },
        { label: "Nota" },
        { label: "Fornecedor", isLong: true },
        { label: "Itens", isNumber: true },
        { label: "Total", isNumber: true }
      ],
      rows: visible.map(invoice => [
        formatDateBR(invoice.entry_date),
        formatDateBR(invoice.issue_date),
        invoice.number,
        invoice.supplier_name,
        String(invoice.items.length),
        formatCurrency(invoice.total)
      ]),
      footer: ["Total", "", "", "", "", formatCurrency(total)]
    } : null;
  }

  return (
    <div className="svc-page">
      <section className="svc-header">
        <div>
          <h2>Importação de NF-e</h2>
          <p>Coloque o XML da nota de compra para dar entrada no estoque e lançar as parcelas a pagar.</p>
        </div>

        <div className="svc-header-actions">
          <ReportButtons
            getReport={getReport}
            disabled={visible.length === 0 || loadedFilters !== applied || Boolean(errorMessage)}
          />
          {permissions.canCreate && (
            <button type="button" className="svc-primary-button" disabled={!listsReady} onClick={() => setImporting(true)}>
              <FileUp size={17} /> Importar XML
            </button>
          )}
        </div>
      </section>

      <section className="svc-content">
        <form
          className="prod-filters"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <label>
            Entrada de
            <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} />
          </label>
          <label>
            Até
            <input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} />
          </label>
          <label className="is-wide">
            Número, fornecedor ou chave
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {invalidPeriod ? (
          <div className="svc-state svc-state-error">Confira o período: a data inicial não pode ser maior que a final.</div>
        ) : errorMessage ? (
          <div className="svc-state svc-state-error">{errorMessage}</div>
        ) : loading ? (
          <div className="svc-state">Carregando notas...</div>
        ) : visible.length === 0 ? (
          <div className="svc-state">Nenhuma nota importada com esses filtros.</div>
        ) : (
          <>
            <div className="svc-table-wrapper">
              <table className="svc-table">
                <thead>
                  <tr>
                    <th>Entrada</th>
                    <th>Nota</th>
                    <th>Fornecedor</th>
                    <th className="svc-number">Itens</th>
                    <th className="svc-number">Total</th>
                    <th className="svc-actions-col">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(invoice => (
                    <tr key={invoice.id}>
                      <td>{formatDateBR(invoice.entry_date)}</td>
                      <td>
                        <strong>nº {invoice.number}</strong>
                        <small>emitida em {formatDateBR(invoice.issue_date)}</small>
                      </td>
                      <td className="svc-description">{invoice.supplier_name}</td>
                      <td className="svc-number">{invoice.items.length}</td>
                      <td className="svc-number">{formatCurrency(invoice.total)}</td>
                      <td className="svc-actions-col">
                        <div className="svc-actions">
                          <button
                            type="button"
                            className="svc-icon-button"
                            title="Ver itens"
                            aria-label={`Ver itens da nota ${invoice.number}`}
                            onClick={() => setViewing(invoice)}
                          >
                            <Eye size={16} />
                          </button>
                          {permissions.canDelete && (
                            <button
                              type="button"
                              className="svc-icon-button svc-icon-danger"
                              title="Desfazer importação"
                              aria-label={`Desfazer a importação da nota ${invoice.number}`}
                              onClick={() => void handleUndo(invoice)}
                            >
                              <Undo2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="svc-totals-line">
              {visible.length} {visible.length === 1 ? "nota" : "notas"} · {formatCurrency(total)}
            </div>
          </>
        )}
      </section>

      {importing && (
        <Modal title="Importar NF-e de compra" subtitle="Confira os itens antes de gravar" width={980} onClose={() => setImporting(false)}>
          <NfeImportForm
            products={products}
            suppliers={suppliers}
            onCancel={() => setImporting(false)}
            onSaved={async () => {
              setImporting(false);
              await Promise.all([load(), loadLists()]);
            }}
          />
        </Modal>
      )}

      {viewing && (
        <Modal title={`NF-e nº ${viewing.number}`} subtitle={viewing.supplier_name} width={860} onClose={() => setViewing(null)}>
          <div className="arc-form">
            <small className="arc-hint">Chave de acesso: {viewing.access_key}</small>
            <div className="svc-table-wrapper">
              <table className="svc-table">
                <thead>
                  <tr>
                    <th>Item da nota</th>
                    <th>Produto</th>
                    <th className="svc-number">Na nota</th>
                    <th className="svc-number">No estoque</th>
                    <th className="svc-number">Custo</th>
                  </tr>
                </thead>
                <tbody>
                  {viewing.items.map(item => (
                    <tr key={item.id}>
                      <td>
                        {item.description}
                        {item.supplier_code && <small>{item.supplier_code}</small>}
                      </td>
                      <td>{item.products ? `${item.products.code} - ${item.products.description}` : "Não lançado"}</td>
                      <td className="svc-number">{formatQuantity(item.quantity)} {item.unit}</td>
                      <td className="svc-number">
                        {item.stock_quantity === null ? "—" : `${formatQuantity(item.stock_quantity)} ${item.products?.unit ?? ""}`}
                      </td>
                      <td className="svc-number">{formatCurrency(item.total_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default NfeImport;
