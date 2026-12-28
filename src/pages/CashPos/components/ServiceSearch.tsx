import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Link } from "react-router-dom";

import { Search } from "lucide-react";

import type { Service } from "../../../types/service";
import { formatCurrency } from "../../../utils/currency";

import "../../../components/SearchSelect/SearchSelect.css";

type ServiceSearchProps = {
  services: Service[];
  onPick: (service: Service) => void;
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Busca de serviços: a lista abre por cima da tela e cada escolha entra na venda. */
function ServiceSearch({ services, onPick }: ServiceSearchProps) {
  const listId = useId();
  const activeRef = useRef<HTMLLIElement>(null);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);

  const available = services.filter(service => service.active);
  const term = normalize(search);
  const visible = available.filter(service =>
    !term || normalize(`${service.code} ${service.description}`).includes(term)
  );

  useEffect(() => {
    if (open) {
      activeRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active]);

  function show() {
    setActive(0);
    setOpen(true);
  }

  // O cursor continua na busca: dá para digitar o próximo serviço em seguida
  function pick(service: Service) {
    onPick(service);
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

  if (available.length === 0) {
    return (
      <p className="pos-empty">
        Nenhum serviço ativo. Cadastre em <Link to="/servicos/cadastro">Cadastro de serviços</Link>.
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
          placeholder="Buscar serviço pelo nome ou código..."
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && visible[active] ? `${listId}-${active}` : undefined}
          aria-label="Buscar serviço pelo nome ou código"
        />
      </label>

      {open && (
        // Segura o cursor na busca enquanto se clica ou rola a lista
        <div className="search-select-popup pos-search-popup" onMouseDown={event => event.preventDefault()}>
          <ul id={listId} role="listbox" aria-label="Serviços">
            {visible.map((service, index) => (
              <li
                key={service.id}
                id={`${listId}-${index}`}
                ref={index === active ? activeRef : undefined}
                role="option"
                aria-selected={index === active}
                className={index === active ? "is-active" : ""}
                onClick={() => pick(service)}
              >
                <span className="pos-search-code">{service.code}</span>
                <span className="pos-search-name">{service.description}</span>
                <strong>{service.unit_price > 0 ? formatCurrency(service.unit_price) : "Sem preço"}</strong>
              </li>
            ))}
          </ul>

          {visible.length === 0 && <p>Nenhum serviço encontrado com essa busca.</p>}
        </div>
      )}
    </div>
  );
}

export default ServiceSearch;
