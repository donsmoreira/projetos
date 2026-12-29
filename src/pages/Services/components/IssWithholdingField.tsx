import type { Company } from "../../../types/company";
import type { IssTaxation } from "../../../types/service";
import { withholdingBlock } from "../../../utils/nfseRules";

type IssWithholdingFieldProps = {
  id: string;
  company: Company | null | undefined;
  taxation: IssTaxation;
  value: boolean;
  onChange: (withheld: boolean) => void;
};

/** Tipo de retenção do ISS (tpRetISSQN): 1 não retido, 2 retido pelo tomador. */
function IssWithholdingField({ id, company, taxation, value, onChange }: IssWithholdingFieldProps) {
  const block = withholdingBlock(company, taxation);

  return (
    <div className="arc-field">
      <label htmlFor={id}>Tipo de retenção do ISS</label>
      <select id={id} value={value ? "tomador" : "nao"} onChange={event => onChange(event.target.value === "tomador")}>
        <option value="nao">Não retido</option>
        <option value="tomador" disabled={Boolean(block)}>Retido pelo tomador</option>
      </select>
      {block && <small className="arc-hint">{block}</small>}
    </div>
  );
}

export default IssWithholdingField;
