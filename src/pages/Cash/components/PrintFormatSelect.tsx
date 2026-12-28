import type { PrintFormat } from "../../../utils/printPage";

type PrintFormatSelectProps = {
  id: string;
  value: PrintFormat;
  onChange: (format: PrintFormat) => void;
  disabled?: boolean;
};

function PrintFormatSelect({ id, value, onChange, disabled }: PrintFormatSelectProps) {
  return (
    <select
      id={id}
      value={value}
      onChange={event => onChange(event.target.value as PrintFormat)}
      disabled={disabled}
      aria-label="Formato do papel"
    >
      <option value="80mm">80mm (bobina)</option>
      <option value="a4">Folha A4</option>
    </select>
  );
}

export default PrintFormatSelect;
