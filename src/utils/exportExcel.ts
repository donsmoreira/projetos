import type { PrintCell, ReportDocument } from "./printReport";

/**
 * Relatório em Excel (.xlsx), feito aqui mesmo, sem biblioteca.
 * Um .xlsx é um zip com alguns arquivos XML dentro. Usa o mesmo documento da
 * impressão: valores em R$ viram número e datas viram data, para dar para somar.
 */

const STYLE = { text: 0, bold: 1, money: 2, date: 3, percent: 4, boldMoney: 5, title: 6, number: 7, boldPercent: 8 };

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;\\-&quot;R$&quot;\\ #,##0.00"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">${[[0, 0], [0, 1], [164, 0], [14, 0], [10, 0], [164, 1], [0, 2], [3, 0], [10, 1]]
  .map(([format, font]) => `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`)
  .join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

type ExcelCell = { value: string | number; style: number };

function parseNumber(text: string) {
  return Number(text.replace(/\./g, "").replace(",", "."));
}

/** "- R$ 1.234,56" → -1234.56 · "12,5%" → 0.125 · "31/12/2026" → data · o resto fica texto */
export function toExcelCell(cell: PrintCell, isNumber: boolean, bold = false): ExcelCell {
  const text = (Array.isArray(cell) ? cell.join(" · ") : cell).replace(/\u00a0/g, " ").trim();

  if (isNumber) {
    const money = /^([+\-−]?)\s*(-?)R\$\s*(-?)([\d.]+,\d{2})(?:\s*\((?:sobra|falta)\))?$/.exec(text);

    if (money) {
      const negative = [money[1] === "-" || money[1] === "−", money[2] === "-", money[3] === "-"].some(Boolean);
      const value = parseNumber(money[4]);
      return { value: negative && value !== 0 ? -value : value, style: bold ? STYLE.boldMoney : STYLE.money };
    }

    const percent = /^(-?[\d.]+(?:,\d+)?)%$/.exec(text);

    if (percent) {
      return { value: Math.round(parseNumber(percent[1]) * 1e4) / 1e6, style: bold ? STYLE.boldPercent : STYLE.percent };
    }
  } else {
    const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);

    if (date) {
      // O Excel conta os dias a partir de 30/12/1899
      const days = (Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1])) - Date.UTC(1899, 11, 30)) / 86400000;
      return { value: days, style: STYLE.date };
    }
  }

  return { value: text, style: bold ? STYLE.bold : STYLE.text };
}

function escapeXml(text: string) {
  return text
    // Caracteres de controle deixam o arquivo inválido
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);
}

function sheetXml(rows: ExcelCell[][], widths: number[]) {
  const body = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${
    row.map((cell, index) => {
      const ref = `r="${columnName(index)}${rowIndex + 1}" s="${cell.style}"`;
      return typeof cell.value === "number"
        ? `<c ${ref}><v>${cell.value}</v></c>`
        : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`;
    }).join("")
  }</row>`).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${
    widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")
  }</cols><sheetData>${body}</sheetData></worksheet>`;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip sem compressão (o Excel abre normalmente) */
function zip(files: [string, string][]) {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  // Data fixa (01/01/2026): o conteúdo do relatório é que importa
  const common = (crc: number, size: number, nameLength: number) => [
    [2, 20], [2, 0x0800], [2, 0], [2, 0], [2, ((2026 - 1980) << 9) | (1 << 5) | 1],
    [4, crc], [4, size], [4, size], [2, nameLength], [2, 0]
  ];

  const pack = (fields: number[][]) => {
    const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
    const view = new DataView(bytes.buffer);
    let position = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(position, value, true);
      else view.setUint32(position, value, true);
      position += size;
    }
    return bytes;
  };

  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const fields = common(crc32(data), data.length, nameBytes.length);
    const header = pack([[4, 0x04034b50], ...fields]);

    parts.push(header, nameBytes, data);
    directory.push(
      pack([[4, 0x02014b50], [2, 20], ...fields, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]),
      nameBytes
    );
    offset += header.length + nameBytes.length + data.length;
  }

  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const all = [...parts, ...directory, pack([
    [4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, directorySize], [4, offset], [2, 0]
  ])];

  const result = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of all) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}

/** Monta o arquivo .xlsx do relatório. */
export function buildExcel(report: ReportDocument) {
  const { company, title, filters, summary, columns, rows, footer } = report;
  const text = (value: string, style = STYLE.text): ExcelCell => ({ value, style });
  const table = (row: PrintCell[], bold = false) =>
    row.map((cell, index) => toExcelCell(cell, Boolean(columns[index]?.isNumber), bold));

  const tableRows = rows.map(row => table(row));
  const all: ExcelCell[][] = [
    [text(title, STYLE.title)],
    [text(company.name)],
    ...filters.map(([name, value]) => [text(name, STYLE.bold), text(value)]),
    ...(summary ? [[], ...summary.map(([name, value]) => [
      text(name, STYLE.bold),
      /^\d+$/.test(value) ? { value: Number(value), style: STYLE.number } : toExcelCell(value, true)
    ])] : []),
    [],
    columns.map(column => text(column.label, STYLE.bold)),
    ...tableRows,
    ...(footer ? [table(footer, true)] : [])
  ];

  const widths = columns.map((column, index) => {
    const lengths = tableRows.map(row => {
      const cell = row[index];
      return !cell ? 0 : typeof cell.value === "number" ? 14 : cell.value.length;
    });
    const longest = lengths.reduce((max, length) => Math.max(max, length), Math.max(column.label.length, index < 2 ? 16 : 10));
    return Math.min(longest + 2, 60);
  });

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const packageNs = "http://schemas.openxmlformats.org/package/2006";
  const officeNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";

  return zip([
    ["[Content_Types].xml", `${xml}<Types xmlns="${packageNs}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`],
    ["_rels/.rels", `${xml}<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${officeNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${officeNs}"><sheets><sheet name="Relatório" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${xml}<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${officeNs}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${officeNs}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES_XML],
    ["xl/worksheets/sheet1.xml", sheetXml(all, widths)]
  ]);
}

/** Baixa o relatório em Excel. */
export function exportExcel(report: ReportDocument) {
  const blob = new Blob([buildExcel(report)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  // O nome do arquivo não aceita / : * ? " < > |
  link.download = `${report.title.replace(/[\\/:*?"<>|]+/g, "-")}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
