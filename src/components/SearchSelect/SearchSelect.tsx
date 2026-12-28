import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { ChevronDown } from "lucide-react";

import "./SearchSelect.css";

export type SearchSelectOption = {
  value: string;
  label: string;
  icon?: ReactNode;
};

type SearchSelectProps = {
  /** Nome do campo, para leitores de tela */
  label: string;
  value: string;
  options: SearchSelectOption[];
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder?: string;
  emptyText?: string;
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Lista de abrir com busca. Abre por cima da tela, com barra de rolagem. */
function SearchSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  searchPlaceholder = "Digite para buscar...",
  emptyText = "Nada encontrado."
}: SearchSelectProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);

  const term = normalize(search);
  const visible = options.filter(option => !term || normalize(option.label).includes(term));
  const selected = options.find(option => option.value === value);

  // Clicar fora fecha a lista
  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointer);
    return () => document.removeEventListener("pointerdown", handlePointer);
  }, [open]);

  useEffect(() => {
    if (open) {
      activeRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active]);

  // Perto do fim de uma janela: rola até a lista aparecer inteira
  useEffect(() => {
    if (open) {
      popupRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open]);

  function toggle() {
    setSearch("");
    setActive(Math.max(options.findIndex(option => option.value === value), 0));
    setOpen(current => !current);
  }

  function choose(option: SearchSelectOption) {
    onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();

      if (visible[active]) {
        choose(visible[active]);
      }
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(current => Math.min(current + 1, visible.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(current => Math.max(current - 1, 0));
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className="search-select" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="search-select-button"
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${selected?.label ?? placeholder}`}
      >
        <span className={selected ? "search-select-value" : "search-select-value is-placeholder"}>
          {selected?.icon}
          {selected?.icon ? `- ${selected.label}` : selected?.label ?? placeholder}
        </span>
        <ChevronDown size={16} />
      </button>

      {open && (
        <div className="search-select-popup" ref={popupRef}>
          <input
            type="text"
            autoFocus
            value={search}
            onChange={event => {
              setSearch(event.target.value);
              setActive(0);
            }}
            onKeyDown={handleKey}
            placeholder={searchPlaceholder}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={visible[active] ? `${listId}-${active}` : undefined}
            aria-label={`Buscar: ${label}`}
          />

          <ul id={listId} role="listbox" aria-label={label}>
            {visible.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                ref={index === active ? activeRef : undefined}
                role="option"
                aria-selected={option.value === value}
                className={[
                  option.value === value ? "is-selected" : "",
                  index === active ? "is-active" : ""
                ].join(" ")}
                onClick={() => choose(option)}
              >
                {option.icon}
                <span>{option.icon ? `- ${option.label}` : option.label}</span>
              </li>
            ))}
          </ul>

          {visible.length === 0 && <p>{emptyText}</p>}
        </div>
      )}
    </div>
  );
}

export default SearchSelect;
