import { useState } from "react";

import { formatQuantity, parseQuantity } from "../../utils/quantity";

type QuantityInputProps = {
  id?: string;
  value: number;
  onChange: (value: number) => void;
  /** Casas depois da vírgula (0 = só inteiro) */
  decimals?: number;
  disabled?: boolean;
  placeholder?: string;
  "aria-label"?: string;
};

/** Campo de quantidade com vírgula (1,250). Zerado aparece vazio, para digitar direto. */
function QuantityInput({ id, value, onChange, decimals = 3, disabled, placeholder = "0", "aria-label": label }: QuantityInputProps) {
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <input
      id={id}
      type="text"
      inputMode={decimals > 0 ? "decimal" : "numeric"}
      autoComplete="off"
      aria-label={label}
      disabled={disabled}
      placeholder={placeholder}
      value={editing ?? (value === 0 ? "" : formatQuantity(value))}
      onFocus={event => {
        setEditing(value === 0 ? "" : formatQuantity(value).replace(/\./g, ""));
        event.target.select();
      }}
      onChange={event => {
        const [whole, ...rest] = event.target.value.replace(/\./g, ",").replace(/[^\d,]/g, "").split(",");
        const text = decimals > 0 && rest.length > 0
          ? `${whole.slice(0, 8)},${rest.join("").slice(0, decimals)}`
          : whole.slice(0, 8);

        setEditing(text);
        onChange(parseQuantity(text));
      }}
      onBlur={() => setEditing(null)}
    />
  );
}

export default QuantityInput;
