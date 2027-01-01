import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Link } from "react-router-dom";

import { Search } from "lucide-react";

import { formatCurrency } from "../../../utils/currency";
import { formatQuantity } from "../../../utils/quantity";

import type { SaleOption } from "./saleOption";

import "../../../components/SearchSelect/SearchSelect.css";

type ItemSearchProps = {
  options: SaleOption[];
  /** Empresa com o módulo Produtos */
  hasProducts: boolean;
  onPick: (option: SaleOption) => void;
};

const MAX_RESULTS = 80;

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Busca de produtos e serviços: a lista abre por cima da tela e cada escolha entra na venda. */
function ItemSearch({ options, hasProducts, onPick }: ItemSearchProps) {
  const listId = useId();
  const activeRef = useRef<HTMLLIElement>(null);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);

  const term = normalize(search);
  // Código ou código de barras igual ao digitado vem primeiro: o leitor manda o número e o Enter
  const isExact = (option: SaleOption) => Boolean(term) && (normalize(option.code) === term || option.barcode === term);
  const matches = options.filter(option =>
    !term || normalize(`${option.code} ${option.barcode} ${option.description}`).includes(term)
  );
  const visible = [...matches.filter(isExact), ...matches.filter(option => !isExact(option))].slice(0, MAX_RESULTS);
  const what = hasProducts ? "produto ou serviço" : "serviço";

  useEffect(() => {
    if (open) {
      activeRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active]);

  function show() {
    setActive(0);
    setOpen(true);
  }

  // O cursor continua na busca: dá para digitar o próximo item em seguida
  function pick(option: SaleOption) {
    onPick(option);
    setSearch("");
    setOpen(false);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();

      if (open && visible[active]) {
        pick(visible[active]);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();

      if (open) {
        setActive(current => Math.max(Math.min(current + 1, visible.length - 1), 0));
      } else {
        show();
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(current => Math.max(current - 1, 0));
    }
  }

  if (options.length === 0) {
    return (
      <p className="pos-empty">
        {hasProducts ? (
          <>
            Nenhum produto ou serviço ativo. Cadastre em <Link to="/produtos/cadastro">Cadastro de produtos</Link> ou{" "}
            <Link to="/servicos/cadastro">Cadastro de serviços</Link>.
          </>
        ) : (
          <>Nenhum serviço ativo. Cadastre em <Link to="/servicos/cadastro">Cadastro de serviços</Link>.</>
        )}
      </p>
    );
  }

  return (
    <div className="search-select">
      <label className="cash-register-search pos-search">
        <Search size={16} />
        <input
          type="text"
          autoComplete="off"
          value={search}
          onChange={event => {
            setSearch(event.target.value);
            show();
          }}
          onClick={() => {
            if (!open) {
              show();
            }
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKey}
          placeholder={`Buscar ${what} pelo nome ou código...`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && visible[active] ? `${listId}-${active}` : undefined}
          aria-label={`Buscar ${what} pelo nome ou código`}
        />
      </label>

      {open && (
        // Segura o cursor na busca enquanto se clica ou rola a lista
        <div className="search-select-popup pos-search-popup" onMouseDown={event => event.preventDefault()}>
          <ul id={listId} role="listbox" aria-label={hasProducts ? "Produtos e serviços" : "Serviços"}>
            {visible.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${index}`}
                ref={index === active ? activeRef : undefined}
                role="option"
                aria-selected={index === active}
                className={index === active ? "is-active" : ""}
                onClick={() => pick(option)}
              >
                <span className="pos-search-code">{option.code}</span>
                <span className="pos-search-name">{option.description}</span>
                {option.stock !== null && (
                  <small className={option.stock <= 0 ? "pos-search-stock is-empty" : "pos-search-stock"}>
                    {formatQuantity(option.stock)} {option.unit}
                  </small>
                )}
                <strong>{option.price > 0 ? formatCurrency(option.price) : "Sem preço"}</strong>
              </li>
            ))}
          </ul>

          {visible.length === 0 && <p>Nenhum {what} encontrado com essa busca.</p>}
        </div>
      )}
    </div>
  );
}

export default ItemSearch;
