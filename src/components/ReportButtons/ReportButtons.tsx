import { FileSpreadsheet, Printer } from "lucide-react";

import { exportExcel } from "../../utils/exportExcel";
import { printReport } from "../../utils/printReport";
import type { ReportDocument } from "../../utils/printReport";

import "./ReportButtons.css";

type ReportButtonsProps = {
  /** Monta o relatório que está na tela (null = nada para mostrar) */
  getReport: () => ReportDocument | null;
  /** Sem nada na tela para imprimir ou exportar */
  disabled?: boolean;
};

/** Botões dos relatórios: imprime em folha A4 ou baixa em Excel o que foi buscado */
function ReportButtons({ getReport, disabled = false }: ReportButtonsProps) {
  function run(action: (report: ReportDocument) => void) {
    const report = getReport();

    if (report) {
      action(report);
    }
  }

  return (
    <div className="report-buttons">
      <button
        type="button"
        className="print-button"
        onClick={() => run(exportExcel)}
        disabled={disabled}
        title={disabled ? "Busque um relatório com resultados para exportar" : "Baixar este relatório em Excel"}
      >
        <FileSpreadsheet size={16} />
        Excel
      </button>

      <button
        type="button"
        className="print-button"
        onClick={() => run(printReport)}
        disabled={disabled}
        title={disabled ? "Busque um relatório com resultados para imprimir" : "Imprimir este relatório"}
      >
        <Printer size={16} />
        Imprimir
      </button>
    </div>
  );
}

export default ReportButtons;
