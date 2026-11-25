import type { Response } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { pdfLines, type TabularReport } from '../../domain/reports/tabular.js';
import type { ReportKind } from './report.schemas.js';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PDF_CONTENT_TYPE = 'application/pdf';

const MAX_SHEET_NAME = 31;
const MIN_COLUMN_WIDTH = 12;

// reporte-<tipo>-<AAAA-MM-DD>.<extensión>
export function exportFilename(kind: ReportKind, extension: 'xlsx' | 'pdf', now: Date = new Date()): string {
  return `reporte-${kind}-${now.toISOString().slice(0, 10)}.${extension}`;
}

function setDownloadHeaders(res: Response, contentType: string, filename: string): void {
  res.status(200);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  // Contiene datos del torneo: que ninguna caché intermedia lo guarde
  res.setHeader('Cache-Control', 'no-store');
}

// Si el archivo ya empezó a enviarse no se puede responder con un error: se corta la conexión
function abortDownload(res: Response, error: unknown): never {
  if (res.headersSent) res.destroy(error instanceof Error ? error : undefined);
  throw error;
}

// El .xlsx se arma fila por fila y se envía a la respuesta; no se guarda en disco ni se acumula completo en memoria
async function writeWorkbook(report: TabularReport, res: Response): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });

  for (const sheet of report.sheets) {
    const worksheet = workbook.addWorksheet(sheet.name.slice(0, MAX_SHEET_NAME));
    worksheet.columns = sheet.headers.map((header) => ({ width: Math.max(MIN_COLUMN_WIDTH, header.length + 2) }));

    const header = worksheet.addRow(sheet.headers);
    header.font = { bold: true };
    header.commit();
    for (const row of sheet.rows) worksheet.addRow(row).commit();
    worksheet.commit();
  }
  await workbook.commit();
}

export async function sendExcel(res: Response, kind: ReportKind, report: TabularReport): Promise<void> {
  setDownloadHeaders(res, XLSX_CONTENT_TYPE, exportFilename(kind, 'xlsx'));
  try {
    await writeWorkbook(report, res);
  } catch (error) {
    abortDownload(res, error);
  }
}

// El PDF se escribe línea por línea sobre la respuesta; el texto de las filas es el de pdfLines
function writeDocument(report: TabularReport, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: report.title } });
    doc.on('error', reject);
    res.once('error', reject);
    res.once('finish', resolve);
    doc.pipe(res);

    doc.font('Helvetica-Bold').fontSize(16).text(report.title);
    for (const sheet of report.sheets) {
      // [título, '', nombre, encabezados, ...filas]: el título ya se escribió
      const [name = sheet.name, headers = '', ...rows] = pdfLines({ title: '', sheets: [sheet] }).slice(2);
      doc.moveDown().font('Helvetica-Bold').fontSize(12).text(name);
      doc.font('Helvetica-Bold').fontSize(9).text(headers);
      doc.font('Helvetica').fontSize(9);
      for (const line of rows) doc.text(line);
    }
    doc.end();
  });
}

export async function sendPdf(res: Response, kind: ReportKind, report: TabularReport): Promise<void> {
  setDownloadHeaders(res, PDF_CONTENT_TYPE, exportFilename(kind, 'pdf'));
  try {
    await writeDocument(report, res);
  } catch (error) {
    abortDownload(res, error);
  }
}
