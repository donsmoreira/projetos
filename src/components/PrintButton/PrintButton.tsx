import { Printer } from "lucide-react";

import "./PrintButton.css";

type PrintButtonProps = {
  onClick: () => void;
  /** Sem nada na tela para imprimir */
  disabled?: boolean;
};

/** Botão "Imprimir" dos relatórios: imprime o que foi buscado, em folha A4 */
function PrintButton({ onClick, disabled = false }: PrintButtonProps) {
  return (
    <button
      type="button"
      className="print-button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? "Busque um relatório com resultados para imprimir" : "Imprimir este relatório"}
    >
      <Printer size={16} />
      Imprimir
    </button>
  );
}

export default PrintButton;
