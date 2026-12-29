import BusinessDimensionSelect from "../BusinessDimensionSelect/BusinessDimensionSelect";

type MovementDimensionsProps = {
  /** Começo dos ids dos campos (cada tela usa o seu) */
  prefix: string;
  /** Saída usa centro de custos; entrada, centro de lucros */
  isExpense: boolean;
  centerId: string;
  businessUnitId: string;
  onCenterChange: (id: string) => void;
  onBusinessUnitChange: (id: string) => void;
};

/** Centro e unidade de uma movimentação manual (sempre opcionais). */
function MovementDimensions({
  prefix,
  isExpense,
  centerId,
  businessUnitId,
  onCenterChange,
  onBusinessUnitChange
}: MovementDimensionsProps) {
  return (
    <div className="arc-form-grid">
      <div className="arc-field">
        <label htmlFor={`${prefix}-center`}>
          {isExpense ? "Centro de custos" : "Centro de lucros"} (opcional)
        </label>

        <BusinessDimensionSelect
          id={`${prefix}-center`}
          kind={isExpense ? "centro_custo" : "centro_lucro"}
          value={centerId}
          onChange={onCenterChange}
        />
      </div>

      <div className="arc-field">
        <label htmlFor={`${prefix}-unit`}>
          Unidade de negócios (opcional)
        </label>

        <BusinessDimensionSelect
          id={`${prefix}-unit`}
          kind="unidade_negocio"
          value={businessUnitId}
          onChange={onBusinessUnitChange}
        />
      </div>
    </div>
  );
}

export default MovementDimensions;
