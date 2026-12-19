import { Search } from "lucide-react";

import "./FilterSearchButton.css";

type FilterSearchButtonProps = {
  /** Sem onClick, o botão envia o formulário dos filtros (Enter também busca) */
  onClick?: () => void;
  /** Há filtro mudado que ainda não foi buscado: o botão fica destacado */
  pending?: boolean;
  label?: string;
  disabled?: boolean;
};

/** Botão "Buscar" que aplica os filtros da tela */
function FilterSearchButton({
  onClick,
  pending = false,
  label = "Buscar",
  disabled = false
}: FilterSearchButtonProps) {
  return (
    <button
      type={onClick ? "button" : "submit"}
      className={`filter-search-button${pending ? " filter-search-button-pending" : ""}`}
      onClick={onClick}
      disabled={disabled}
      title={pending ? "Há filtros novos: clique para buscar" : "Aplicar os filtros"}
    >
      <Search size={16} />
      {label}
    </button>
  );
}

export default FilterSearchButton;
