import {
  useEffect,
  useMemo,
  useState
} from "react";

import {
  deleteClient,
  listClients,
  setClientActive
} from "../../services/clientsService";

import type {
  Client
} from "../../types/client";

import { matchesLocation } from "../../utils/address";

import LocationFilter from "../../components/LocationFilter/LocationFilter";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import SearchBar from "./components/SearchBar";
import ClientTable from "./components/ClientTable";
import ClientModal from "./components/ClientModal";

import { usePermissions } from "../../hooks/useCompany";

import "./Clients.css";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { confirmDelete } from "../../services/deleteGuard";

function Clients() {
  const permissions = usePermissions("clientes");

  const [clients, setClients] =
    useState<Client[]>([]);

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

  const [selectedClient, setSelectedClient] =
    useState<Client | null>(null);

  async function loadClients() {
    try {
      setLoading(true);
      setErrorMessage("");

      const data = await listClients();

      setClients(data);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível carregar os clientes.";

      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }

  // Carrega ao abrir a tela (fora do efeito, para não atualizar a tela dentro dele)
  useEffect(() => {
    const timer = window.setTimeout(() => void loadClients(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredClients = useMemo(() => {
    const { searchTerm, stateFilter, cityFilter, statusFilter } = searchFilters.applied;

    const normalizedSearch =
      searchTerm
        .trim()
        .toLowerCase();

    return clients.filter(client => {
      if (statusFilter === "ativos" && client.active === false) {
        return false;
      }

      if (statusFilter === "inativos" && client.active !== false) {
        return false;
      }

      if (!matchesLocation(client, stateFilter, cityFilter)) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      const fields = [
        client.name,
        client.type,
        client.document,
        client.trade_name,
        client.phone,
        client.email,
        client.city,
        client.neighborhood,
        client.street
      ];

      return fields.some(field =>
        String(field ?? "")
          .toLowerCase()
          .includes(normalizedSearch)
      );
    });
  }, [clients, searchFilters.applied]);

  const hasLocationFilter = Boolean(searchFilters.applied.stateFilter || searchFilters.applied.cityFilter);

  function handleNewClient() {
    setSelectedClient(null);
    setIsModalOpen(true);
  }

  function handleEditClient(
    client: Client
  ) {
    setSelectedClient(client);
    setIsModalOpen(true);
  }

  function handleCloseModal() {
    setIsModalOpen(false);
    setSelectedClient(null);
  }

  async function handleDeleteClient(
    client: Client
  ) {
    const confirmed =
      await confirmDelete(
        "clients",
        client.id,
        `Tem certeza que deseja excluir o cliente "${client.name}"?`
      );

    if (!confirmed) {
      return;
    }

    try {
      await deleteClient(client.id);
      await loadClients();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível excluir o cliente.";

      await appAlert(message);
    }
  }

  async function handleToggleClient(
    client: Client
  ) {
    const activating = client.active === false;

    const confirmed = await appConfirm(
      activating
        ? `Reativar o cliente "${client.name}"?`
        : `Inativar o cliente "${client.name}"? Ele deixa de aparecer em novos lançamentos e agendamentos, mas o histórico continua.`
    );

    if (!confirmed) {
      return;
    }

    try {
      await setClientActive(client.id, activating);
      await loadClients();
    } catch (error) {
      await appAlert(
        error instanceof Error
          ? error.message
          : "Não foi possível alterar a situação do cadastro."
      );
    }
  }

  async function handleClientSaved() {
    await loadClients();
    handleCloseModal();
  }

  return (
    <div className="clients-page">
      <section className="clients-header">
        <div>
          <h2>Clientes</h2>

          <p>
            Gerencie os clientes cadastrados no sistema.
          </p>
        </div>

        {permissions.canCreate && (
<button
          type="button"
          className="clients-new-button"
          onClick={handleNewClient}
        >
          Novo cliente
        </button>
)}
      </section>

      <section className="clients-content">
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
            items={clients}
            state={stateFilter}
            city={cityFilter}
            onChange={(state, city) => {
              setStateFilter(state);
              setCityFilter(city);
            }}
            idPrefix="clients"
          />

          <div className="location-filter-field list-status-field">
          <label htmlFor="clients-status">Situação</label>
          <select
            id="clients-status"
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
            {filteredClients.length} de {clients.length} clientes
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
          <div className="clients-state">
            Carregando clientes...
          </div>
        )}

        {!loading && errorMessage && (
          <div className="clients-state clients-state-error">
            {errorMessage}
          </div>
        )}

        {!loading && !errorMessage && (
          <ClientTable
            clients={filteredClients}
            onEdit={permissions.canUpdate ? handleEditClient : undefined}
            onDelete={permissions.canDelete ? handleDeleteClient : undefined}
            onToggleActive={permissions.canUpdate ? handleToggleClient : undefined}
          />
        )}
      </section>

      <ClientModal
        open={isModalOpen}
        client={selectedClient}
        onClose={handleCloseModal}
        onSaved={handleClientSaved}
      />
    </div>
  );
}

export default Clients;