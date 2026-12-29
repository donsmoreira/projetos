import {
  useEffect,
  useMemo,
  useState
} from "react";

import type { ReactNode } from "react";

import {
  deleteReceivable,
  listReceivables,
  receiveReceivablesBatch,
  renegotiateReceivables,
  reverseReceivableReceipt,
  undoReceivablesRenegotiation
} from "../../services/receivablesService";

import type {
  Receivable
} from "../../types/receivable";

import type { BatchEntry } from "../../types/entryBatch";

import { listAllBusinessDimensions } from "../../services/businessDimensionsService";
import type { BusinessDimension } from "../../types/businessDimension";
import { dimensionOptions } from "../../utils/businessDimensions";
import EntryFiltersBar from "../../components/EntryFilters/EntryFiltersBar";
import { EMPTY_ENTRY_FILTERS, filterEntries, getInitialEntryFilters, uniqueOptions } from "../../utils/entryFilters";
import type { EntryFiltersState } from "../../utils/entryFilters";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import ReceivableTable from "./components/ReceivableTable";
import ReceivableModal from "./components/ReceivableModal";
import ReceiptModal from "./components/ReceiptModal";
import SelectionBar from "../../components/EntryBatch/SelectionBar";
import BatchSettleModal from "../../components/EntryBatch/BatchSettleModal";
import RenegotiationModal from "../../components/EntryBatch/RenegotiationModal";

function toBatchEntry(receivable: Receivable): BatchEntry {
  return {
    id: receivable.id,
    description: receivable.description,
    party: receivable.clients?.name || (receivable.sale_id ? "Consumidor final" : "Cliente não informado"),
    partyId: receivable.client_id,
    dueDate: receivable.due_date,
    total:
      Number(receivable.original_value || 0) +
      Number(receivable.interest || 0) +
      Number(receivable.penalty || 0),
    managementAccountId: receivable.management_account_id,
    category: receivable.category,
    createdAt: receivable.created_at
  };
}

import { usePermissions } from "../../hooks/useCompany";

import "./Receivables.css";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { documentDigits, formatDocument } from "../../utils/document";

type ReceivablesProps = {
  /** Aberta por cima do Caixa: começa nas contas em aberto e a baixa é esta janela */
  renderCashReceipt?: (entries: BatchEntry[], onClose: () => void, onSaved: () => Promise<void>) => ReactNode;
  /** Depois de receber, estornar etc. (o Caixa atualiza o saldo) */
  onChanged?: () => Promise<void> | void;
};

/** Conta de cartão: quem paga é a operadora, não o cliente no balcão */
function isCardReceivable(receivable: Receivable) {
  const method = receivable.cash_sale_payments?.method;

  return Boolean(receivable.card_receipt_id) || method === "debito" || method === "credito"
    || /^Forma de pagamento: Cartão|Maquininha: /.test(receivable.notes ?? "");
}

/** Texto da busca: nome e CPF/CNPJ, com e sem pontuação */
function clientSearchText(receivable: Receivable) {
  const digits = documentDigits(receivable.clients?.document);

  return [
    receivable.clients?.name ?? (receivable.sale_id ? "Consumidor final" : ""),
    digits,
    digits && formatDocument(digits)
  ].join(" ");
}

function Receivables({ renderCashReceipt, onChanged }: ReceivablesProps) {
  const isCash = Boolean(renderCashReceipt);
  const permissions = usePermissions("contas_receber");

  const [receivables, setReceivables] =
    useState<Receivable[]>([]);

  const [filters, setFilters] =
    useState<EntryFiltersState>(() => isCash
      ? { ...EMPTY_ENTRY_FILTERS, situation: "aberto" }
      : getInitialEntryFilters());

  // Centros e unidades: opções dos filtros e nomes na tabela
  const [dimensions, setDimensions] =
    useState<BusinessDimension[]>([]);

  useEffect(() => {
    let active = true;

    listAllBusinessDimensions()
      .then(data => {
        if (active) {
          setDimensions(data);
        }
      })
      .catch(() => {
        // Sem os cadastros a lista de contas continua funcionando
      });

    return () => {
      active = false;
    };
  }, []);

  const centerOptions = useMemo(
    () => dimensionOptions(dimensions, "centro_lucro"),
    [dimensions]
  );

  const unitOptions = useMemo(
    () => dimensionOptions(dimensions, "unidade_negocio"),
    [dimensions]
  );

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters =
    useAppliedFilters(filters);

  const [selectedIds, setSelectedIds] =
    useState<Set<string>>(new Set());

  const [isBatchOpen, setIsBatchOpen] =
    useState(false);

  const [isRenegotiationOpen, setIsRenegotiationOpen] =
    useState(false);

  const [loading, setLoading] =
    useState(true);

  const [errorMessage, setErrorMessage] =
    useState("");

  const [
    isReceivableModalOpen,
    setIsReceivableModalOpen
  ] = useState(false);

  const [
    isReceiptModalOpen,
    setIsReceiptModalOpen
  ] = useState(false);

  const [
    selectedReceivable,
    setSelectedReceivable
  ] = useState<Receivable | null>(null);

  async function loadReceivables() {
    try {
      setLoading(true);
      setErrorMessage("");

      const data =
        await listReceivables();

      setReceivables(isCash ? data.filter(item => !isCardReceivable(item)) : data);

      // Mantém marcadas só as que continuam pendentes
      const pendingIds = new Set(
        data.filter(item => item.status === "pendente").map(item => item.id)
      );
      setSelectedIds(current =>
        new Set([...current].filter(id => pendingIds.has(id)))
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível carregar as contas a receber.";

      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }

  async function reload() {
    await loadReceivables();
    await onChanged?.();
  }

  // Carrega ao abrir a tela (fora do efeito, para não atualizar a tela dentro dele)
  useEffect(() => {
    const timer = window.setTimeout(() => void loadReceivables(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredReceivables = useMemo(
    () => filterEntries(
      receivables,
      searchFilters.applied,
      receivable => receivable.client_id ?? "",
      clientSearchText,
      dimensions
    ),
    [receivables, searchFilters.applied, dimensions]
  );

  // Opções dos filtros: só clientes e contas gerenciais que aparecem nas contas
  const clientOptions = useMemo(
    () => uniqueOptions(receivables.map(receivable => [receivable.client_id, receivable.clients?.name ?? "Cliente não informado"])),
    [receivables]
  );

  const accountOptions = useMemo(
    () => uniqueOptions(receivables.map(receivable => [receivable.management_account_id, receivable.category || receivable.management_accounts?.name || ""])),
    [receivables]
  );

  const selectedReceivables = useMemo(
    () => receivables.filter(
      receivable => receivable.status === "pendente" && selectedIds.has(receivable.id)
    ),
    [receivables, selectedIds]
  );

  const selectedEntries = useMemo(
    () => selectedReceivables.map(toBatchEntry),
    [selectedReceivables]
  );

  const selectedTotal = useMemo(
    () => Math.round(selectedEntries.reduce((sum, entry) => sum + Math.round(entry.total * 100), 0)) / 100,
    [selectedEntries]
  );

  const canSelect =
    permissions.canSettle ||
    (permissions.canCreate && permissions.canUpdate);

  /** No Caixa, um cliente por vez: várias parcelas, mas todas da mesma pessoa */
  async function warnOneClient() {
    await appAlert(
      "No Caixa, receba um cliente por vez: dá para marcar várias parcelas, desde que sejam do mesmo cliente. Use o filtro Cliente para ver só as dele.",
      { title: "Receber crediário" }
    );
  }

  function handleToggleSelect(receivable: Receivable) {
    if (
      isCash && !selectedIds.has(receivable.id) &&
      selectedReceivables.some(item => item.client_id !== receivable.client_id)
    ) {
      void warnOneClient();
      return;
    }

    setSelectedIds(current => {
      const next = new Set(current);

      if (next.has(receivable.id)) {
        next.delete(receivable.id);
      } else {
        next.add(receivable.id);
      }

      return next;
    });
  }

  function handleToggleAll(checked: boolean) {
    const pending = filteredReceivables.filter(receivable => receivable.status === "pendente");
    const visiblePending = pending.map(receivable => receivable.id);

    if (
      isCash && checked &&
      new Set([...selectedReceivables, ...pending].map(receivable => receivable.client_id)).size > 1
    ) {
      void warnOneClient();
      return;
    }

    setSelectedIds(current => {
      const next = new Set(current);
      visiblePending.forEach(id => (checked ? next.add(id) : next.delete(id)));
      return next;
    });
  }

  function handleOpenBatch() {
    if (!isCash && selectedReceivables.length === 1) {
      handleOpenReceipt(selectedReceivables[0]);
      return;
    }

    setIsBatchOpen(true);
  }

  async function handleOpenRenegotiation() {
    const clients = new Set(selectedReceivables.map(receivable => receivable.client_id));

    if (clients.size > 1) {
      await appAlert(
        "A renegociação é feita com um cliente só: marque contas do mesmo cliente.",
        { title: "Renegociação" }
      );
      return;
    }

    setIsRenegotiationOpen(true);
  }

  async function handleBatchSaved() {
    setIsBatchOpen(false);
    setIsRenegotiationOpen(false);
    setSelectedIds(new Set());
    await reload();
  }

  async function handleUndoRenegotiation(receivable: Receivable) {
    if (!receivable.renegotiation_id) {
      return;
    }

    const newOnes = receivables.filter(
      item => item.renegotiated_from === receivable.renegotiation_id
    );

    const oldOnes = receivables.filter(
      item => item.renegotiation_id === receivable.renegotiation_id
    );

    const hasDown = newOnes.some(item => item.down_payment && item.status === "recebido");

    const confirmed = await appConfirm(
      `Desfazer a renegociação? As ${newOnes.length} conta(s) criadas na renegociação serão excluídas${hasDown ? " (a entrada recebida é estornada)" : ""} e as ${oldOnes.length} conta(s) antigas voltam a ficar pendentes.`,
      { title: "Desfazer renegociação", confirmLabel: "Sim", cancelLabel: "Não" }
    );

    if (!confirmed) {
      return;
    }

    try {
      await undoReceivablesRenegotiation(receivable.renegotiation_id);
      await reload();
    } catch (error) {
      await appAlert(
        error instanceof Error
          ? error.message
          : "Não foi possível desfazer a renegociação."
      );
    }
  }

  function handleNewReceivable() {
    setSelectedReceivable(null);
    setIsReceivableModalOpen(true);
  }

  function handleEditReceivable(
    receivable: Receivable
  ) {
    setSelectedReceivable(receivable);
    setIsReceivableModalOpen(true);
  }

  function handleOpenReceipt(
    receivable: Receivable
  ) {
    // No Caixa, o botão da linha recebe só ela, na mesma janela das marcadas
    if (isCash) {
      setSelectedIds(new Set([receivable.id]));
      setIsBatchOpen(true);
      return;
    }

    setSelectedReceivable(receivable);
    setIsReceiptModalOpen(true);
  }

  function handleCloseReceivableModal() {
    setIsReceivableModalOpen(false);
    setSelectedReceivable(null);
  }

  function handleCloseReceiptModal() {
    setIsReceiptModalOpen(false);
    setSelectedReceivable(null);
  }

  async function handleDeleteReceivable(
    receivable: Receivable
  ) {
    const confirmed =
      await appConfirm(
        `Tem certeza que deseja excluir a conta "${receivable.description}"?`
      );

    if (!confirmed) {
      return;
    }

    try {
      await deleteReceivable(
        receivable.id
      );

      await reload();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível excluir a conta.";

      await appAlert(message);
    }
  }

  async function handleReverseReceipt(
    receivable: Receivable
  ) {
    const rest = receivables.find(
      item => item.partial_of === receivable.id
    );

    const batch = receivable.batch_id
      ? receivables.filter(item => item.batch_id === receivable.batch_id && item.status === "recebido")
      : [];

    const confirmed =
      await appConfirm(
        batch.length > 1
          ? `"${receivable.description}" foi recebida em lote com outras ${batch.length - 1} conta(s). O estorno desfaz o lote inteiro (${batch.length} contas voltam a ficar pendentes). Deseja estornar?`
          : rest && rest.status === "pendente"
            ? `Deseja estornar o recebimento de "${receivable.description}"? O restante em aberto ("${rest.description}") volta para esta conta.`
            : `Deseja estornar o recebimento de "${receivable.description}"?`
      );

    if (!confirmed) {
      return;
    }

    try {
      await reverseReceivableReceipt(
        receivable
      );

      await reload();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível estornar o recebimento.";

      await appAlert(message);
    }
  }

  async function handleReceivableSaved() {
    await reload();
    handleCloseReceivableModal();
  }

  async function handleReceiptSaved() {
    await reload();
    handleCloseReceiptModal();
  }

  return (
    <div className="receivables-page">
      {!isCash && <section className="receivables-header">
        <div>
          <h2>Contas a Receber</h2>

          <p>
            Gerencie receitas, vencimentos e recebimentos.
          </p>
        </div>

        {permissions.canCreate && (
<button
          type="button"
          className="receivables-new-button"
          onClick={handleNewReceivable}
        >
          Nova conta
        </button>
)}
      </section>}

      <section className="receivables-content">
        <EntryFiltersBar
          filters={filters}
          onChange={setFilters}
          onApply={searchFilters.apply}
          onClear={() => {
            setFilters(EMPTY_ENTRY_FILTERS);
            searchFilters.applyValues(EMPTY_ENTRY_FILTERS);
          }}
          pending={searchFilters.pending}
          partyLabel="Cliente"
          parties={clientOptions}
          managementAccounts={accountOptions}
          centerLabel="Centro de lucros"
          centers={centerOptions}
          businessUnits={unitOptions}
          settledLabel="Recebidas"
          settledDateLabel="Recebimento"
        />

        <SelectionBar
          count={selectedEntries.length}
          total={selectedTotal}
          settleLabel={selectedEntries.length > 1 ? "Receber selecionadas" : "Receber"}
          onSettle={permissions.canSettle ? handleOpenBatch : undefined}
          onRenegotiate={
            permissions.canCreate && permissions.canUpdate
              ? handleOpenRenegotiation
              : undefined
          }
          onClear={() => setSelectedIds(new Set())}
        />

        {loading && (
          <div className="receivables-state">
            Carregando contas a receber...
          </div>
        )}

        {!loading && errorMessage && (
          <div className="receivables-state receivables-state-error">
            {errorMessage}
          </div>
        )}

        {!loading && !errorMessage && (
          <ReceivableTable
            dimensions={dimensions}
            receivables={
              filteredReceivables
            }
            onEdit={permissions.canUpdate ? handleEditReceivable : undefined}
            onDelete={permissions.canDelete ? handleDeleteReceivable : undefined}
            onReceive={permissions.canSettle ? handleOpenReceipt : undefined}
            onReverse={permissions.canSettle ? handleReverseReceipt : undefined}
            onUndoRenegotiation={
              permissions.canUpdate && permissions.canDelete
                ? handleUndoRenegotiation
                : undefined
            }
            selectedIds={selectedIds}
            onToggleSelect={canSelect ? handleToggleSelect : undefined}
            onToggleAll={handleToggleAll}
          />
        )}
      </section>

      {isBatchOpen && selectedEntries.length > 0 &&
        renderCashReceipt?.(selectedEntries, () => setIsBatchOpen(false), handleBatchSaved)}

      {!isCash && isBatchOpen && selectedEntries.length > 1 && (
        <BatchSettleModal
          kind="receber"
          entries={selectedEntries}
          onClose={() => setIsBatchOpen(false)}
          onSubmit={data => receiveReceivablesBatch(selectedEntries.map(entry => entry.id), data)}
          onSaved={handleBatchSaved}
        />
      )}

      {isRenegotiationOpen && selectedEntries.length > 0 && (
        <RenegotiationModal
          kind="receber"
          entries={selectedEntries}
          canSettle={permissions.canSettle}
          onClose={() => setIsRenegotiationOpen(false)}
          onSubmit={async data => {
            await renegotiateReceivables(selectedEntries.map(entry => entry.id), data);
          }}
          onSaved={handleBatchSaved}
        />
      )}

      <ReceivableModal
        open={isReceivableModalOpen}
        receivable={selectedReceivable}
        onClose={
          handleCloseReceivableModal
        }
        onSaved={
          handleReceivableSaved
        }
      />

      <ReceiptModal
        open={isReceiptModalOpen}
        receivable={selectedReceivable}
        onClose={
          handleCloseReceiptModal
        }
        onSaved={
          handleReceiptSaved
        }
      />
    </div>
  );
}

export default Receivables;