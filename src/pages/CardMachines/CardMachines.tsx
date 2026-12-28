import { useCallback, useEffect, useMemo, useState } from "react";

import { Pencil, Search, SmartphoneNfc, Trash2 } from "lucide-react";

import BrandSelect, { BrandIcon } from "../../components/BrandSelect/BrandSelect";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import Modal from "../../components/Modal/Modal";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { usePermissions } from "../../hooks/useCompany";
import { listAccountsWithBalance } from "../../services/bankAccountsService";
import { listAllBusinessDimensions } from "../../services/businessDimensionsService";
import { deleteCardMachine, listCardMachines } from "../../services/cardMachinesService";
import type { AccountWithBalance } from "../../types/bankAccount";
import type { BusinessDimension } from "../../types/businessDimension";
import type { CardMachine } from "../../types/cardMachine";
import { formatAccountLabel } from "../../utils/bank";
import { dimensionOptions } from "../../utils/businessDimensions";
import { dimensionMatcher } from "../../utils/entryFilters";

import CardMachineForm from "./components/CardMachineForm";

import "../Cash/Cash.css";
import "./CardMachines.css";

type PageData = {
  machines: CardMachine[];
  bankAccounts: AccountWithBalance[];
  dimensions: BusinessDimension[];
};

type ModalState = { machine: CardMachine | null } | null;

const EMPTY: PageData = { machines: [], bankAccounts: [], dimensions: [] };
const NO_FILTERS = { name: "", bank: "", brand: "", center: "" };

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

function formatRate(rate: number) {
  return `${rate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function formatDays(days: number) {
  return days === 0 ? "no mesmo dia" : `em ${days} ${days === 1 ? "dia" : "dias"}`;
}

async function fetchData(): Promise<PageData> {
  const [machines, bankAccounts, dimensions] = await Promise.all([
    listCardMachines(),
    listAccountsWithBalance("banco"),
    listAllBusinessDimensions()
  ]);

  return { machines, bankAccounts, dimensions };
}

/** Máquinas de cartão: banco que recebe, bandeira, centro de lucros, taxas e prazos. */
function CardMachines() {
  const permissions = usePermissions("contas_bancarias");

  const [data, setData] = useState<PageData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [modal, setModal] = useState<ModalState>(null);

  const [draft, setDraft] = useState(NO_FILTERS);
  const filters = useAppliedFilters(draft);

  const load = useCallback(async () => {
    try {
      setData(await fetchData());
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível carregar as máquinas de cartão."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visible = useMemo(() => {
    const { name, bank, brand, center } = filters.applied;
    const term = normalize(name);
    const matchesCenter = dimensionMatcher(center, data.dimensions);

    return data.machines.filter(machine =>
      (!term || normalize(machine.name).includes(term)) &&
      (!bank || machine.bankAccountId === bank) &&
      (!brand || machine.brand === brand) &&
      matchesCenter(machine.profitCenterId)
    );
  }, [data, filters.applied]);

  const accountById = new Map(data.bankAccounts.map(account => [account.id, account]));
  const dimensionById = new Map(data.dimensions.map(item => [item.id, item]));
  const hasActions = permissions.canUpdate || permissions.canDelete;

  function setFilter(field: keyof typeof NO_FILTERS, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  async function handleDelete(machine: CardMachine) {
    const confirmed = await appConfirm(
      `Tem certeza que deseja excluir a máquina "${machine.name}" (${machine.brand})? As vendas já feitas continuam como estão.`,
      { title: "Excluir", confirmLabel: "Sim", cancelLabel: "Não", tone: "danger" }
    );

    if (!confirmed) {
      return;
    }

    try {
      await deleteCardMachine(machine.id);
      await load();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível excluir a máquina."));
    }
  }

  return (
    <div className="cash-page">
      <section className="cash-header">
        <div>
          <h2>Máquinas de Cartão</h2>
          <p>Banco que recebe, bandeira, taxas e prazos de cada máquina. A venda no cartão do Caixa usa estes dados.</p>
        </div>

        {permissions.canCreate && (
          <button type="button" className="cash-new-button" onClick={() => setModal({ machine: null })}>
            Nova máquina
          </button>
        )}
      </section>

      <form
        className="cash-register-filters card-machine-filters"
        onSubmit={event => {
          event.preventDefault();
          filters.apply();
        }}
      >
        <label className="cash-register-search">
          <Search size={16} />
          <input
            type="search"
            value={draft.name}
            onChange={event => setFilter("name", event.target.value)}
            placeholder="Pesquisar máquina pelo nome..."
            aria-label="Pesquisar máquina pelo nome"
          />
        </label>

        <select value={draft.bank} onChange={event => setFilter("bank", event.target.value)} aria-label="Banco">
          <option value="">Todos os bancos</option>
          {data.bankAccounts.map(account => (
            <option key={account.id} value={account.id}>{formatAccountLabel(account)}</option>
          ))}
        </select>

        <select value={draft.center} onChange={event => setFilter("center", event.target.value)} aria-label="Centro de lucros">
          <option value="">Todos os centros de lucros</option>
          <option value="sem">Sem centro de lucros</option>
          {dimensionOptions(data.dimensions, "centro_lucro").map(center => (
            <option key={center.id} value={center.id}>{center.name}</option>
          ))}
        </select>

        <div className="card-machine-brand-filter">
          <BrandSelect value={draft.brand} onChange={brand => setFilter("brand", brand)} allLabel="Todas as bandeiras" />
        </div>

        <FilterSearchButton pending={filters.pending} />
      </form>

      {loading && <div className="cash-state">Carregando máquinas...</div>}

      {!loading && errorMessage && <div className="cash-state cash-state-error">{errorMessage}</div>}

      {!loading && !errorMessage && data.machines.length === 0 && (
        <div className="cash-state">
          <SmartphoneNfc size={32} />
          <h3>Nenhuma máquina cadastrada</h3>
          <p>Sem ela, a venda no cartão entra sem desconto de taxa.</p>
        </div>
      )}

      {!loading && !errorMessage && data.machines.length > 0 && visible.length === 0 && (
        <div className="cash-state">Nenhuma máquina encontrada com esse filtro.</div>
      )}

      {!loading && !errorMessage && visible.length > 0 && (
        <div className="cash-table-wrapper">
          <table className="cash-table">
            <thead>
              <tr>
                <th>Máquina</th>
                <th>Bandeira</th>
                <th>Banco que recebe</th>
                <th>Centro de lucros</th>
                <th className="is-number">Débito</th>
                <th className="is-number">Crédito à vista</th>
                <th className="is-number">Parcelado</th>
                {hasActions && <th className="cash-table-actions">Ações</th>}
              </tr>
            </thead>

            <tbody>
              {visible.map(machine => (
                <tr key={machine.id}>
                  <td><strong>{machine.name}</strong></td>
                  <td>
                    <span className="cash-register-role">
                      <BrandIcon brand={machine.brand} /> {machine.brand}
                    </span>
                  </td>
                  <td>{formatAccountLabel(accountById.get(machine.bankAccountId)) || "—"}</td>
                  <td>{dimensionById.get(machine.profitCenterId)?.name ?? "—"}</td>
                  <td className="is-number">
                    {formatRate(machine.debitRate)}
                    <small className="cash-table-sub">{formatDays(machine.debitDays)}</small>
                  </td>
                  <td className="is-number">
                    {formatRate(machine.creditRate)}
                    <small className="cash-table-sub">{formatDays(machine.creditDays)}</small>
                  </td>
                  <td className="is-number">
                    {formatRate(machine.creditInstallmentRate)}
                    <small className="cash-table-sub">1ª {formatDays(machine.creditDays)}</small>
                  </td>
                  {hasActions && (
                    <td className="cash-table-actions">
                      <div className="cash-register-actions">
                        {permissions.canUpdate && (
                          <button
                            type="button"
                            className="cash-icon-button"
                            onClick={() => setModal({ machine })}
                            title="Editar máquina"
                            aria-label={`Editar ${machine.name} ${machine.brand}`}
                          >
                            <Pencil size={15} />
                          </button>
                        )}

                        {permissions.canDelete && (
                          <button
                            type="button"
                            className="cash-icon-button cash-icon-danger"
                            onClick={() => void handleDelete(machine)}
                            title="Excluir máquina"
                            aria-label={`Excluir ${machine.name} ${machine.brand}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <Modal
          title={modal.machine ? "Editar máquina de cartão" : "Nova máquina de cartão"}
          subtitle="As taxas e os prazos valem para as próximas vendas."
          width={640}
          onClose={() => setModal(null)}
        >
          <CardMachineForm
            machine={modal.machine}
            bankAccounts={data.bankAccounts}
            onCancel={() => setModal(null)}
            onSaved={async () => {
              setModal(null);
              await load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export default CardMachines;
