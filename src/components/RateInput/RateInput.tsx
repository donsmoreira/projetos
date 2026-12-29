import { useState } from "react";

type RateInputProps = {
  id: string;
  value: number | null;
  onChange: (value: number | null) => void;
  max?: number;
  disabled?: boolean;
  /** Vazio é diferente de zero (ex.: alíquota do ISS não informada) */
  blankIsNull?: boolean;
};

const parse = (text: string) => (text === "" ? null : Math.round(Number(text) * 100) / 100);

/** Campo de porcentagem que pode ficar em branco: apagar não vira "0". */
function RateInput({ id, value, onChange, max = 100, disabled = false, blankIsNull = false }: RateInputProps) {
  const show = (rate: number | null) => (rate === null || (!blankIsNull && rate === 0) ? "" : String(rate));

  const [text, setText] = useState(() => show(value));

  // O texto digitado vale enquanto for o mesmo número; se o valor mudou por fora, mostra o novo
  const typed = parse(text);
  const same = blankIsNull ? typed === value : (typed ?? 0) === (value ?? 0);

  return (
    <input
      id={id}
      type="number"
      min={0}
      max={max}
      step="0.01"
      inputMode="decimal"
      disabled={disabled}
      value={same ? text : show(value)}
      onChange={event => {
        setText(event.target.value);
        onChange(parse(event.target.value));
      }}
    />
  );
}

export default RateInput;
