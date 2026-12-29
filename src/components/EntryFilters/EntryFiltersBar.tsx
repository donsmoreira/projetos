import { Search, X } from "lucide-react";

import FilterSearchButton from "../FilterSearchButton/FilterSearchButton";
import { countActiveFilters } from "../../utils/entryFilters";
import type {
  EntryDateField,
  EntryFiltersState,
  EntrySituation
} from "../../utils/entryFilters";

import "./EntryFiltersBar.css";

type Option = { id: string; name: string };

type EntryFiltersBarProps = {
  filters: EntryFiltersState;
  onChange: (filters: EntryFiltersState) => void;
  /** Botão Buscar (ou Enter): aplica os filtros */
  onApply: () => void;
  /** Limpar: tira os filtros e já busca */
  onClear: () => void;
  /** Há filtro mudado e ainda não buscado */
  pending: boolean;
  /** "Fornecedor" ou "Cliente" */
  partyLabel: string;
  parties: Option[];
  managementAccounts: Option[];
  /** "Centro de custos" ou "Centro de lucros" */
  centerLabel: string;
  centers: Option[];
  businessUnits: Option[];
  /** "Pagas" ou "Recebidas" */
  settledLabel: string;
  /** "Pagamento" ou "Recebimento" */
  settledDateLabel: string;
};

function EntryFiltersBar({
  filters,
  onChange,
  onApply,
  onClear,
  pending,
  partyLabel,
  parties,
  managementAccounts,
  centerLabel,
  centers,
  businessUnits,
  settledLabel,
  settledDateLabel
}: EntryFiltersBarProps) {
  const active = countActiveFilters(filters);

  function set<K extends keyof EntryFiltersState>(key: K, value: EntryFiltersState[K]) {
    onChange({ ...filters, [key]: value });
  }

  return (
    <form
      className="entry-filters"
      onSubmit={event => {
        event.preventDefault();
        onApply();
      }}
    >
      <div className="entry-filters-search">
        <Search size={18} className="entry-filters-search-icon" />
        <input
          type="search"
          value={filters.search}
          onChange={event => set("search", event.target.value)}
          placeholder={`Pesquisar por descrição, ${partyLabel === "Cliente" ? "cliente, CPF/CNPJ" : partyLabel.toLowerCase()} ou conta gerencial...`}
          aria-label="Pesquisar"
        />
      </div>

      <div className="entry-filters-grid">
        <div className="entry-filter entry-filter-period">
          <label htmlFor="ef-date-field">Período por</label>
          <div className="entry-filter-period-row">
            <select
              id="ef-date-field"
              value={filters.dateField}
              onChange={event => set("dateField", event.target.value as EntryDateField)}
            >
              <option value="vencimento">Vencimento</option>
              <option value="emissao">Emissão</option>
              <option value="baixa">{settledDateLabel}</option>
            </select>
            <input
              type="date"
              value={filters.startDate}
              onChange={event => set("startDate", event.target.value)}
              aria-label="Data inicial"
              title="De"
            />
            <span>até</span>
            <input
              type="date"
              value={filters.endDate}
              onChange={event => set("endDate", event.target.value)}
              aria-label="Data final"
              title="Até"
            />
          </div>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-situation">Status</label>
          <select
            id="ef-situation"
            value={filters.situation}
            onChange={event => set("situation", event.target.value as EntrySituation)}
          >
            <option value="todos">Todos</option>
            <option value="aberto">Em aberto (todas)</option>
            <option value="vencida">Vencidas</option>
            <option value="no_prazo">Dentro do prazo</option>
            <option value="baixada">{settledLabel}</option>
            <option value="renegociada">Renegociadas</option>
          </select>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-document">Nº do documento</label>
          <input
            id="ef-document"
            type="search"
            value={filters.document}
            onChange={event => set("document", event.target.value)}
            placeholder="Ex.: 12345"
          />
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-boleto">Boleto</label>
          <select
            id="ef-boleto"
            value={filters.boleto}
            onChange={event => set("boleto", event.target.value as EntryFiltersState["boleto"])}
          >
            <option value="">Todos</option>
            <option value="sim">Só boleto</option>
            <option value="nao">Sem boleto</option>
          </select>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-account">Conta gerencial</label>
          <select
            id="ef-account"
            value={filters.managementAccount}
            onChange={event => set("managementAccount", event.target.value)}
          >
            <option value="">Todas</option>
            <option value="sem">Sem conta gerencial</option>
            {managementAccounts.map(account => (
              <option key={account.id} value={account.id}>{account.name}</option>
            ))}
          </select>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-center">{centerLabel}</label>
          <select
            id="ef-center"
            value={filters.center}
            onChange={event => set("center", event.target.value)}
          >
            <option value="">Todos</option>
            <option value="sem">Sem {centerLabel.toLowerCase()}</option>
            {centers.map(center => (
              <option key={center.id} value={center.id}>{center.name}</option>
            ))}
          </select>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-unit">Unidade de negócios</label>
          <select
            id="ef-unit"
            value={filters.businessUnit}
            onChange={event => set("businessUnit", event.target.value)}
          >
            <option value="">Todas</option>
            <option value="sem">Sem unidade de negócios</option>
            {businessUnits.map(unit => (
              <option key={unit.id} value={unit.id}>{unit.name}</option>
            ))}
          </select>
        </div>

        <div className="entry-filter">
          <label htmlFor="ef-party">{partyLabel}</label>
          <select
            id="ef-party"
            value={filters.party}
            onChange={event => set("party", event.target.value)}
          >
            <option value="">Todos</option>
            {parties.map(party => (
              <option key={party.id} value={party.id}>{party.name}</option>
            ))}
          </select>
        </div>

        <FilterSearchButton pending={pending} />

        {active > 0 && (
          <button
            type="button"
            className="entry-filters-clear"
            onClick={onClear}
            title="Tirar todos os filtros"
          >
            <X size={15} />
            Limpar filtros ({active})
          </button>
        )}
      </div>
    </form>
  );
}

export default EntryFiltersBar;
