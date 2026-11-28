import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

export function exportToExcel(
  rows: Record<string, string | number>[],
  sheetName: string,
  fileName: string
): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportToCsv(rows: Record<string, string | number>[], fileName: string): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.map(escape).join(','),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
  ];
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports any RTL Arabic table/report cleanly to PDF by rendering to a crisp high-DPI
 * Canvas (using the locally loaded Cairo font) and embedding the pages inside jsPDF.
 * Works 100% offline with zero broken Arabic glyph shaping!
 */
export async function exportArabicTableToPdf(options: {
  title: string;
  subtitle?: string;
  headerText?: string;
  footerSignatures?: string[];
  columns: string[];
  rows: Array<Array<string | number>>;
  fileName: string;
}): Promise<void> {
  const width = 1400;
  const padding = 56;
  const rowHeight = 44;
  const headerHeight = 165;
  const footerHeight = 90;
  const maxRowsPerPage = 16;

  const totalPages = Math.max(1, Math.ceil(options.rows.length / maxRowsPerPage));
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();

  for (let p = 0; p < totalPages; p++) {
    const slice = options.rows.slice(p * maxRowsPerPage, (p + 1) * maxRowsPerPage);
    const canvasHeight = headerHeight + (slice.length + 1) * rowHeight + footerHeight + padding;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(840, canvasHeight);
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top emerald bar
    ctx.fillStyle = '#064E3B';
    ctx.fillRect(0, 0, canvas.width, 12);

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';

    // Header brand & title
    ctx.fillStyle = '#064E3B';
    ctx.font = '700 22px Cairo, sans-serif';
    ctx.fillText(options.headerText || 'إتقان | ITQAN — إدارة مراكز تحفيظ القرآن الكريم', width - padding, 56);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 28px Cairo, sans-serif';
    ctx.fillText(options.title, width - padding, 98);

    if (options.subtitle) {
      ctx.fillStyle = '#64748B';
      ctx.font = '500 16px Cairo, sans-serif';
      ctx.fillText(options.subtitle, width - padding, 130);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748B';
    ctx.font = '500 14px Cairo, sans-serif';
    ctx.fillText(`صفحة ${p + 1} من ${totalPages}`, padding, 56);

    // Table
    const tableW = width - padding * 2;
    const colCount = Math.max(1, options.columns.length);
    const colW = tableW / colCount;
    let y = headerHeight;

    // Header row
    ctx.fillStyle = '#064E3B';
    ctx.fillRect(padding, y, tableW, rowHeight);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 15px Cairo, sans-serif';
    ctx.textAlign = 'center';
    for (let c = 0; c < colCount; c++) {
      // RTL: first column on the right
      const x = width - padding - c * colW - colW / 2;
      ctx.fillText(String(options.columns[c] ?? '').slice(0, 26), x, y + 28);
    }
    y += rowHeight;

    // Data rows
    for (let r = 0; r < slice.length; r++) {
      ctx.fillStyle = r % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
      ctx.fillRect(padding, y, tableW, rowHeight);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.strokeRect(padding, y, tableW, rowHeight);

      ctx.fillStyle = '#0F172A';
      ctx.font = '500 14px Cairo, sans-serif';
      for (let c = 0; c < colCount; c++) {
        const x = width - padding - c * colW - colW / 2;
        const val = String(slice[r][c] ?? '—').slice(0, 28);
        ctx.fillText(val, x, y + 28);
      }
      y += rowHeight;
    }

    // Signatures footer
    if (options.footerSignatures && options.footerSignatures.length > 0) {
      const sigY = canvas.height - 50;
      ctx.fillStyle = '#475569';
      ctx.font = '600 15px Cairo, sans-serif';
      const sigStep = tableW / options.footerSignatures.length;
      options.footerSignatures.forEach((sig, idx) => {
        ctx.textAlign = 'center';
        ctx.fillText(sig, width - padding - idx * sigStep - sigStep / 2, sigY);
      });
    }

    if (p > 0) pdf.addPage();
    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
  }

  pdf.save(options.fileName.endsWith('.pdf') ? options.fileName : `${options.fileName}.pdf`);
}
