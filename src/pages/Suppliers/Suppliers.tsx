import {
  useEffect,
  useMemo,
  useState
} from "react";

import {
  deleteSupplier,
  listSuppliers,
  setSupplierActive
} from "../../services/suppliersService";

import type {
  Supplier
} from "../../types/supplier";

import { matchesLocation } from "../../utils/address";

import LocationFilter from "../../components/LocationFilter/LocationFilter";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import SearchBar from "./components/SearchBar";
import SupplierTable from "./components/SupplierTable";
import SupplierModal from "./components/SupplierModal";

import { usePermissions } from "../../hooks/useCompany";

import "./Suppliers.css";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { confirmDelete } from "../../services/deleteGuard";

function Suppliers() {
  const permissions = usePermissions("fornecedores");

  const [suppliers, setSuppliers] =
    useState<Supplier[]>([]);

  const [searchTerm, setSearchTerm] =
    useState("");

  const [stateFilter, setStateFilter] =
    useState("");

  const [cityFilter, setCityFilter] =
    useState("");

  // Ativos (padrão), inativos ou todos
  const [statusFilter, setStatusFilter] =
    useState<"ativos" | "inativos" | "todos">("ativos");

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters =
    useAppliedFilters({ searchTerm, stateFilter, cityFilter, statusFilter });

  const [loading, setLoading] =
    useState(true);

  const [errorMessage, setErrorMessage] =
    useState("");

  const [isModalOpen, setIsModalOpen] =
    useState(false);

  const [selectedSupplier, setSelectedSupplier] =
    useState<Supplier | null>(null);

  async function loadSuppliers() {
    try {
      setLoading(true);
      setErrorMessage("");

      const data = await listSuppliers();

      setSuppliers(data);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível carregar os fornecedores.";

      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }

  // Carrega ao abrir a tela (fora do efeito, para não atualizar a tela dentro dele)
  useEffect(() => {
    const timer = window.setTimeout(() => void loadSuppliers(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredSuppliers = useMemo(() => {
    const { searchTerm, stateFilter, cityFilter, statusFilter } = searchFilters.applied;

    const normalizedSearch =
      searchTerm
        .trim()
        .toLowerCase();

    return suppliers.filter(supplier => {
      if (statusFilter === "ativos" && supplier.active === false) {
        return false;
      }

      if (statusFilter === "inativos" && supplier.active !== false) {
        return false;
      }

      if (!matchesLocation(supplier, stateFilter, cityFilter)) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      const fields = [
        supplier.name,
        supplier.document,
        supplier.trade_name,
        supplier.phone,
        supplier.email,
        supplier.city,
        supplier.neighborhood,
        supplier.street
      ];

      return fields.some(field =>
        String(field ?? "")
          .toLowerCase()
          .includes(normalizedSearch)
      );
    });
  }, [suppliers, searchFilters.applied]);

  const hasLocationFilter = Boolean(searchFilters.applied.stateFilter || searchFilters.applied.cityFilter);

  function handleNewSupplier() {
    setSelectedSupplier(null);
    setIsModalOpen(true);
  }

  function handleEditSupplier(
    supplier: Supplier
  ) {
    setSelectedSupplier(supplier);
    setIsModalOpen(true);
  }

  function handleCloseModal() {
    setIsModalOpen(false);
    setSelectedSupplier(null);
  }

  async function handleDeleteSupplier(
    supplier: Supplier
  ) {
    const confirmed =
      await confirmDelete(
        "suppliers",
        supplier.id,
        `Tem certeza que deseja excluir o fornecedor "${supplier.name}"?`
      );

    if (!confirmed) {
      return;
    }

    try {
      await deleteSupplier(supplier.id);
      await loadSuppliers();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível excluir o fornecedor.";

      await appAlert(message);
    }
  }

  async function handleToggleSupplier(
    supplier: Supplier
  ) {
    const activating = supplier.active === false;

    const confirmed = await appConfirm(
      activating
        ? `Reativar o fornecedor "${supplier.name}"?`
        : `Inativar o fornecedor "${supplier.name}"? Ele deixa de aparecer em novos lançamentos, mas o histórico continua.`
    );

    if (!confirmed) {
      return;
    }

    try {
      await setSupplierActive(supplier.id, activating);
      await loadSuppliers();
    } catch (error) {
      await appAlert(
        error instanceof Error
          ? error.message
          : "Não foi possível alterar a situação do cadastro."
      );
    }
  }

  async function handleSupplierSaved() {
    await loadSuppliers();
    handleCloseModal();
  }

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>Fornecedores</h2>

          <p>
            Gerencie os fornecedores cadastrados no sistema.
          </p>
        </div>

        {permissions.canCreate && (
<button
          type="button"
          className="suppliers-new-button"
          onClick={handleNewSupplier}
        >
          Novo fornecedor
        </button>
)}
      </section>

      <section className="suppliers-content">
        <form
          className="list-filters"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <SearchBar
            value={searchTerm}
            onChange={setSearchTerm}
          />

          <LocationFilter
            items={suppliers}
            state={stateFilter}
            city={cityFilter}
            onChange={(state, city) => {
              setStateFilter(state);
              setCityFilter(city);
            }}
            idPrefix="suppliers"
          />

          <div className="location-filter-field list-status-field">
          <label htmlFor="suppliers-status">Situação</label>
          <select
            id="suppliers-status"
            value={statusFilter}
            onChange={event =>
              setStatusFilter(event.target.value as "ativos" | "inativos" | "todos")
            }
          >
            <option value="ativos">Ativos</option>
            <option value="inativos">Inativos</option>
            <option value="todos">Todos</option>
          </select>
          </div>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {!loading && hasLocationFilter && (
          <div className="list-filters-note">
            {filteredSuppliers.length} de {suppliers.length} fornecedores
            <button
              type="button"
              onClick={() => {
                setStateFilter("");
                setCityFilter("");
                searchFilters.applyValues({ ...searchFilters.applied, stateFilter: "", cityFilter: "" });
              }}
            >
              Limpar estado e cidade
            </button>
          </div>
        )}

        {loading && (
          <div className="suppliers-state">
            Carregando fornecedores...
          </div>
        )}

        {!loading && errorMessage && (
          <div className="suppliers-state suppliers-state-error">
            {errorMessage}
          </div>
        )}

        {!loading && !errorMessage && (
          <SupplierTable
            suppliers={filteredSuppliers}
            onEdit={permissions.canUpdate ? handleEditSupplier : undefined}
            onDelete={permissions.canDelete ? handleDeleteSupplier : undefined}
            onToggleActive={permissions.canUpdate ? handleToggleSupplier : undefined}
          />
        )}
      </section>

      <SupplierModal
        open={isModalOpen}
        supplier={selectedSupplier}
        onClose={handleCloseModal}
        onSaved={handleSupplierSaved}
      />
    </div>
  );
}

export default Suppliers;