import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ArrowDownLeft, ArrowUpRight, Plus, Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import ReportButtons from "../../components/ReportButtons/ReportButtons";
import SearchSelect from "../../components/SearchSelect/SearchSelect";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { listClients } from "../../services/clientsService";
import { listProducts } from "../../services/productsService";
import { deleteStockMovement, listStockMovements } from "../../services/stockService";
import { listSuppliers } from "../../services/suppliersService";
import type { Client } from "../../types/client";
import type { Product } from "../../types/product";
import { STOCK_ORIGIN_LABELS } from "../../types/stock";
import type { StockDirection, StockMovement, StockOrigin } from "../../types/stock";
import type { Supplier } from "../../types/supplier";
import { formatCurrency } from "../../utils/currency";
import { formatDateBR, todayISO } from "../../utils/entryBatch";
import type { ReportDocument } from "../../utils/printReport";
import { formatQuantity } from "../../utils/quantity";

import StockMovementForm from "./components/StockMovementForm";

import "../Services/Services.css";
import "../Products/Products.css";

/** Por que esta movimentação não sai por aqui ("" = dá para excluir) */
function deleteBlock(movement: StockMovement) {
  if (movement.origin === "nfe") return "Veio de uma NF-e: desfaça a importação em Importação de NF-e";
  if (movement.origin === "venda") return "Veio de uma venda: cancele a venda no Caixa";
  if (movement.origin === "cancelamento") return "Devolução de venda cancelada: não pode ser excluída";
  return "";
}

/** PRODUTOS → Movimentação de estoque */
function StockMovements() {
  const permissions = usePermissions("estoque");
  const { active } = useCompany();

  const [startDate, setStartDate] = useState(() => `${todayISO().slice(0, 8)}01`);
  const [endDate, setEndDate] = useState(todayISO);
  const [productId, setProductId] = useState("");
  const [direction, setDirection] = useState<StockDirection | "">("");
  const [origin, setOrigin] = useState<StockOrigin | "">("");
  const [search, setSearch] = useState("");

  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [rows, setRows] = useState<StockMovement[]>([]);
  // Filtros das linhas que estão na tela: a impressão nunca mistura período e valores
  const [loadedFilters, setLoadedFilters] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [formOpen, setFormOpen] = useState(false);

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters({ startDate, endDate, productId, direction, origin, search });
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
      const data = await listStockMovements(applied);

      if (current === request.current) {
        setRows(data);
        setLoadedFilters(applied);
        setErrorMessage("");
      }
    } catch (error) {
      if (current === request.current) {
        setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar as movimentações.");
      }
    } finally {
      if (current === request.current) {
        setLoading(false);
      }
    }
  }, [applied, invalidPeriod]);

  const loadLists = useCallback(async () => {
    const [productRows, supplierRows, clientRows] = await Promise.all([
      listProducts().catch((): Product[] => []),
      listSuppliers().catch((): Supplier[] => []),
      listClients().catch((): Client[] => [])
    ]);
    setProducts(productRows);
    setSuppliers(supplierRows);
    setClients(clientRows);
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

    return invalidPeriod ? [] : rows.filter(row =>
      (!applied.direction || row.direction === applied.direction) &&
      (!applied.origin || row.origin === applied.origin) &&
      (!term || `${row.document_number ?? ""} ${row.party_name ?? ""} ${row.notes ?? ""}`.toLowerCase().includes(term))
    );
  }, [rows, applied, invalidPeriod]);

  const sumCents = (kind: StockDirection) =>
    visible.filter(row => row.direction === kind).reduce((sum, row) => sum + Math.round(row.total * 100), 0) / 100;

  const productOptions = [
    { value: "", label: "Todos os produtos" },
    ...products.map(product => ({ value: product.id, label: `${product.code} - ${product.description}` }))
  ];

  async function handleSaved() {
    setFormOpen(false);
    await Promise.all([load(), loadLists()]);
  }

  async function handleDelete(movement: StockMovement) {
    const name = movement.products?.description ?? "produto";
    const kind = movement.direction === "entrada" ? "entrada" : "saída";

    if (!(await appConfirm(
      `Excluir a ${kind} de ${formatQuantity(movement.quantity)} ${movement.products?.unit ?? ""} de "${name}"? O estoque volta ao que era sem ela.`
    ))) {
      return;
    }

    try {
      await deleteStockMovement(movement.id);
      await Promise.all([load(), loadLists()]);
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir a movimentação.");
    }
  }

  function getReport(): ReportDocument | null {
    const company = active?.company;
    const filteredProduct = products.find(product => product.id === applied.productId);

    return company ? {
      company,
      title: "Relatório de movimentação de estoque",
      landscape: true,
      filters: [
        ["Período", `${formatDateBR(applied.startDate)} a ${formatDateBR(applied.endDate)}`],
        ["Produto", filteredProduct ? `${filteredProduct.code} - ${filteredProduct.description}` : "Todos os produtos"],
        ["Tipo", applied.direction === "entrada" ? "Entradas" : applied.direction === "saida" ? "Saídas" : "Entradas e saídas"],
        ...(applied.origin ? [["Origem", STOCK_ORIGIN_LABELS[applied.origin]] as [string, string]] : []),
        ...(applied.search.trim() ? [["Busca", applied.search.trim()] as [string, string]] : [])
      ],
      summary: [
        ["Movimentações", String(visible.length)],
        ["Entradas", formatCurrency(sumCents("entrada"))],
        ["Saídas", formatCurrency(sumCents("saida"))]
      ],
      columns: [
        { label: "Data" },
        { label: "Documento" },
        { label: "Fornecedor ou cliente", isLong: true },
        { label: "Produto", isLong: true },
        { label: "Tipo" },
        { label: "Origem" },
        { label: "Quantidade", isNumber: true },
        { label: "Valor unitário", isNumber: true },
        { label: "Total", isNumber: true },
        { label: "Saldo", isNumber: true }
      ],
      rows: visible.map(row => [
        formatDateBR(row.movement_date),
        row.document_number ?? "—",
        row.party_name ?? "—",
        row.products ? `${row.products.code} - ${row.products.description}` : "—",
        row.direction === "entrada" ? "Entrada" : "Saída",
        STOCK_ORIGIN_LABELS[row.origin],
        `${formatQuantity(row.quantity)} ${row.products?.unit ?? ""}`,
        formatCurrency(row.unit_value),
        formatCurrency(row.total),
        formatQuantity(row.balance_after)
      ])
    } : null;
  }

  return (
    <div className="svc-page">
      <section className="svc-header">
        <div>
          <h2>Movimentação de estoque</h2>
          <p>Tudo que entrou e saiu: vendas, notas importadas e movimentações manuais.</p>
        </div>

        <div className="svc-header-actions">
          <ReportButtons
            getReport={getReport}
            disabled={visible.length === 0 || loadedFilters !== applied || Boolean(errorMessage)}
          />
          {permissions.canCreate && (
            <button type="button" className="svc-primary-button" onClick={() => setFormOpen(true)}>
              <Plus size={17} /> Nova movimentação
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
            De
            <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} />
          </label>
          <label>
            Até
            <input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} />
          </label>
          <div>
            Produto
            <SearchSelect
              label="Produto"
              value={productId}
              options={productOptions}
              onChange={setProductId}
              placeholder="Todos os produtos"
              searchPlaceholder="Digite o código ou o nome..."
            />
          </div>
          <label>
            Tipo
            <select value={direction} onChange={event => setDirection(event.target.value as StockDirection | "")}>
              <option value="">Entradas e saídas</option>
              <option value="entrada">Entradas</option>
              <option value="saida">Saídas</option>
            </select>
          </label>
          <label>
            Origem
            <select value={origin} onChange={event => setOrigin(event.target.value as StockOrigin | "")}>
              <option value="">Todas</option>
              {(Object.keys(STOCK_ORIGIN_LABELS) as StockOrigin[]).map(key => (
                <option key={key} value={key}>{STOCK_ORIGIN_LABELS[key]}</option>
              ))}
            </select>
          </label>
          <label className="is-wide">
            Documento, fornecedor ou cliente
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {invalidPeriod ? (
          <div className="svc-state svc-state-error">Confira o período: a data inicial não pode ser maior que a final.</div>
        ) : errorMessage ? (
          <div className="svc-state svc-state-error">{errorMessage}</div>
        ) : loading ? (
          <div className="svc-state">Carregando movimentações...</div>
        ) : visible.length === 0 ? (
          <div className="svc-state">Nenhuma movimentação com esses filtros.</div>
        ) : (
          <>
            <div className="svc-table-wrapper">
              <table className="svc-table stock-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Documento</th>
                    <th>Fornecedor ou cliente</th>
                    <th>Produto</th>
                    <th>Tipo</th>
                    <th className="svc-number">Quantidade</th>
                    <th className="svc-number">Valor</th>
                    <th className="svc-number">Total</th>
                    <th className="svc-number">Saldo</th>
                    {permissions.canDelete && <th className="svc-actions-col" aria-label="Ações" />}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(row => {
                    const isEntry = row.direction === "entrada";
                    const block = deleteBlock(row);

                    return (
                      <tr key={row.id}>
                        <td>{formatDateBR(row.movement_date)}</td>
                        <td>{row.document_number ?? "—"}</td>
                        <td className="is-text">
                          {row.party_name ?? "—"}
                          {row.notes && row.origin !== "inicial" && <small>{row.notes}</small>}
                        </td>
                        <td className="is-text">
                          {row.products?.description ?? "—"}
                          <small>{row.products?.code}</small>
                        </td>
                        <td>
                          <span className={isEntry ? "is-positive" : "is-negative"}>
                            {isEntry ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />} {isEntry ? "Entrada" : "Saída"}
                          </span>
                          <small>{STOCK_ORIGIN_LABELS[row.origin]}</small>
                        </td>
                        <td className="svc-number">{formatQuantity(row.quantity)} {row.products?.unit}</td>
                        <td className="svc-number">
                          {formatCurrency(row.unit_value)}
                          <small>{row.origin === "venda" || row.origin === "cancelamento" || !isEntry ? "venda" : "compra"}</small>
                        </td>
                        <td className="svc-number">{formatCurrency(row.total)}</td>
                        <td className="svc-number">
                          <span className={row.balance_after < 0 ? "is-negative" : ""}>{formatQuantity(row.balance_after)}</span>
                        </td>
                        {permissions.canDelete && (
                          <td className="svc-actions-col">
                            <button
                              type="button"
                              className="svc-icon-button svc-icon-danger"
                              title={block || "Excluir movimentação"}
                              aria-label={block || `Excluir movimentação de ${row.products?.description ?? "produto"}`}
                              disabled={Boolean(block)}
                              onClick={() => void handleDelete(row)}
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="svc-totals-line">
              {visible.length} {visible.length === 1 ? "movimentação" : "movimentações"} · entradas {formatCurrency(sumCents("entrada"))} · saídas {formatCurrency(sumCents("saida"))}
            </div>
          </>
        )}
      </section>

      {formOpen && (
        <Modal title="Nova movimentação" subtitle="Entrada ou saída manual no estoque" width={640} onClose={() => setFormOpen(false)}>
          <StockMovementForm
            products={products}
            suppliers={suppliers}
            clients={clients}
            onCancel={() => setFormOpen(false)}
            onSaved={handleSaved}
          />
        </Modal>
      )}
    </div>
  );
}

export default StockMovements;
