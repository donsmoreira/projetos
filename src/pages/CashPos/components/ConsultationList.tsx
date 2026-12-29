import { useState } from "react";

import { Plus, Search } from "lucide-react";

import type { OpenConsultation } from "../../../types/cashSale";
import { formatCurrency } from "../../../utils/currency";

type ConsultationListProps = {
  /** null = não deu para carregar */
  consultations: OpenConsultation[] | null;
  /** As que já estão na venda */
  selected: string[];
  onPick: (consultation: OpenConsultation) => void;
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Consultas da Psicologia finalizadas e ainda não recebidas. */
function ConsultationList({ consultations, selected, onPick }: ConsultationListProps) {
  const [search, setSearch] = useState("");

  if (!consultations) {
    return <p className="pos-empty">Não foi possível carregar as consultas. Atualize a página.</p>;
  }

  if (consultations.length === 0) {
    return <p className="pos-empty">Nenhuma consulta esperando pagamento.</p>;
  }

  const term = normalize(search);
  const visible = consultations.filter(item => !term || normalize(item.client_name).includes(term));

  return (
    <>
      <label className="cash-register-search pos-search">
        <Search size={16} />
        <input
          type="text"
          autoComplete="off"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Buscar pelo nome do paciente..."
          aria-label="Buscar consulta pelo nome do paciente"
        />
      </label>

      <div className="pos-consultations">
        {visible.length === 0 && <p className="pos-empty">Nenhuma consulta encontrada com essa busca.</p>}

        {visible.map(item => {
          const added = selected.includes(item.charge_id);

          return (
            <div key={item.charge_id} className="pos-cart-item">
              <span className="pos-cart-name">
                {item.client_name}
                <small>{item.description}</small>
              </span>
              <strong>{formatCurrency(item.amount)}</strong>
              <button
                type="button"
                className="cash-action"
                disabled={added}
                aria-label={`Cobrar ${item.description} de ${item.client_name}`}
                onClick={() => onPick(item)}
              >
                {added ? "Na venda" : <><Plus size={14} /> Cobrar</>}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}

export default ConsultationList;
