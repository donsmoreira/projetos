import {
  useEffect,
  useMemo,
  useState
} from "react";

import { Link } from "react-router-dom";

import { listBusinessDimensions } from "../../services/businessDimensionsService";
import { DIMENSION_LABELS } from "../../types/businessDimension";
import type {
  BusinessDimension,
  BusinessDimensionKind
} from "../../types/businessDimension";
import { buildAccountTree, flattenAccountTree } from "../../utils/accountTree";

type BusinessDimensionSelectProps = {
  id: string;
  kind: BusinessDimensionKind;
  value: string;
  onChange: (id: string) => void;
};

const INDENT = "    ";

/**
 * Escolha de centro de custos, centro de lucros ou unidade de negócios, em árvore.
 * Igual à conta gerencial: item com subitens é só título; escolhe-se o mais detalhado.
 * Inativos não aparecem (a não ser o que já está neste lançamento).
 */
function BusinessDimensionSelect({ id, kind, value, onChange }: BusinessDimensionSelectProps) {
  const labels = DIMENSION_LABELS[kind];

  const [items, setItems] = useState<BusinessDimension[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;

    listBusinessDimensions(kind)
      .then(data => {
        if (active) {
          setItems(data);
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar o cadastro.");
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [kind]);

  const visible = useMemo(
    () => items.filter(item => item.active || item.id === value),
    [items, value]
  );

  const options = useMemo(
    () => flattenAccountTree(buildAccountTree(visible)),
    [visible]
  );

  const parentIds = useMemo(
    () => new Set(visible.map(item => item.parent_id)),
    [visible]
  );

  if (!loading && !errorMessage && options.length === 0) {
    return (
      <div className="management-account-empty">
        {labels.article === "a" ? "Nenhuma" : "Nenhum"} {labels.singular}.{" "}
        <Link to={labels.path}>Cadastrar</Link>
      </div>
    );
  }

  return (
    <>
      <select
        id={id}
        value={value}
        onChange={event => onChange(event.target.value)}
        disabled={loading}
      >
        <option value="">
          {loading ? "Carregando..." : `Sem ${labels.singular}`}
        </option>

        {options.map(({ account: item, depth }) => {
          const isGroup = parentIds.has(item.id) && item.id !== value;

          return (
            <option key={item.id} value={item.id} disabled={isGroup}>
              {`${INDENT.repeat(depth)}${isGroup ? "▸ " : ""}${item.code ? `${item.code} · ` : ""}${item.name}${item.active ? "" : " (inativo)"}`}
            </option>
          );
        })}
      </select>

      {errorMessage && (
        <small className="management-account-error">{errorMessage}</small>
      )}
    </>
  );
}

export default BusinessDimensionSelect;
