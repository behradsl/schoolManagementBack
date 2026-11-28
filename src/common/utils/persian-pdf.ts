import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PDFDocument = require('pdfkit');

const BLACK = '#000000';
const PAGE_MARGIN = 28;
const HEADER_H = 18;
const ROW_MIN_H = 16;
const RTL_FEATURES = ['rlig', 'calt', 'ccmp', 'locl', 'kern', 'curs', 'mark', 'mkmk'];

function findFont(file: string) {
  const candidates = [
    path.join(process.cwd(), 'assets', 'fonts', file),
    path.join(__dirname, '..', '..', '..', 'assets', 'fonts', file),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function fa(text: string) {
  return String(text ?? '');
}

function textOpts(extra: Record<string, unknown> = {}) {
  return {
    align: 'right' as const,
    lineBreak: true,
    features: RTL_FEATURES,
    ...extra,
  };
}

export function buildPersianPdf(options: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
}): Promise<Buffer> {
  const regular = findFont('Vazirmatn-Regular.ttf');
  const bold = findFont('Vazirmatn-Bold.ttf') || regular;
  if (!regular) {
    throw new Error('فونت وزیرمتن برای خروجی PDF یافت نشد');
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: options.title,
        Author: 'سامانه مدیریت اطلاعات مدرسه',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('Vazir', regular);
    doc.registerFont('Vazir-Bold', bold);

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const startX = PAGE_MARGIN;
    const tableWidth = pageWidth - PAGE_MARGIN * 2;
    const colCount = options.headers.length;
    const weights = [1.1, 1.5, 1.2, 1.3, 1.3, 1.1, 0.9, 1.1];
    const weightSum = weights.slice(0, colCount).reduce((a, b) => a + b, 0);
    const colWidths = Array.from({ length: colCount }, (_, i) =>
      (tableWidth * (weights[i] ?? 1)) / weightSum,
    );
    const colX = (index: number) => {
      let x = startX;
      for (let i = colCount - 1; i > index; i -= 1) x += colWidths[i];
      return x;
    };

    const bottomLimit = pageHeight - PAGE_MARGIN - 16;
    let y = PAGE_MARGIN;

    const paintTitle = () => {
      doc.fillColor(BLACK).strokeColor(BLACK).lineWidth(0.6);
      doc.font('Vazir-Bold').fontSize(13);
      doc.text(fa(options.title), startX, y, textOpts({ width: tableWidth }));
      y = doc.y + 4;
      if (options.subtitle) {
        doc.font('Vazir').fontSize(8);
        doc.text(fa(options.subtitle), startX, y, textOpts({ width: tableWidth }));
        y = doc.y + 8;
      }
      doc.moveTo(startX, y).lineTo(startX + tableWidth, y).stroke();
      y += 8;
    };

    const drawHeader = () => {
      doc.font('Vazir-Bold').fontSize(8).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.6);
      options.headers.forEach((cell, index) => {
        const x = colX(index);
        doc.text(fa(cell), x + 3, y + 4, textOpts({ width: colWidths[index] - 6, lineBreak: false }));
      });
      doc.rect(startX, y, tableWidth, HEADER_H).stroke();
      let gridX = startX;
      for (let i = colCount - 1; i > 0; i -= 1) {
        gridX += colWidths[i];
        doc.moveTo(gridX, y).lineTo(gridX, y + HEADER_H).stroke();
      }
      y += HEADER_H;
    };

    const ensureSpace = (needed: number) => {
      if (y + needed <= bottomLimit) return;
      doc.addPage({ size: 'A4', layout: 'landscape', margin: PAGE_MARGIN });
      y = PAGE_MARGIN;
      paintTitle();
      drawHeader();
    };

    paintTitle();
    drawHeader();

    for (const row of options.rows) {
      doc.font('Vazir').fontSize(8);
      const heights = row.map((cell, index) =>
        doc.heightOfString(fa(cell), {
          width: colWidths[index] - 6,
          align: 'right',
          features: RTL_FEATURES,
        }),
      );
      const rowH = Math.max(ROW_MIN_H, ...heights) + 6;
      ensureSpace(rowH);
      doc.font('Vazir').fontSize(8).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.35);
      row.forEach((cell, index) => {
        const x = colX(index);
        doc.text(fa(cell), x + 3, y + 3, textOpts({ width: colWidths[index] - 6 }));
      });
      doc.rect(startX, y, tableWidth, rowH).stroke();
      let gridX = startX;
      for (let i = colCount - 1; i > 0; i -= 1) {
        gridX += colWidths[i];
        doc.moveTo(gridX, y).lineTo(gridX, y + rowH).stroke();
      }
      y += rowH;
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      doc.font('Vazir').fontSize(7).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.4);
      const footerY = pageHeight - PAGE_MARGIN + 4;
      doc.moveTo(PAGE_MARGIN, pageHeight - PAGE_MARGIN).lineTo(pageWidth - PAGE_MARGIN, pageHeight - PAGE_MARGIN).stroke();
      doc.text(
        fa(`صفحه ${i + 1} از ${range.count}`),
        PAGE_MARGIN,
        footerY,
        textOpts({ width: tableWidth, lineBreak: false }),
      );
    }

    doc.end();
  });
}

export type ReportCardPage = {
  schoolName: string;
  month: string;
  className: string;
  studentName: string;
  headers: string[];
  rows: string[][];
  overall: Array<{ name: string; value: string }>;
};

export function buildReportCards(cards: ReportCardPage[]): Promise<Buffer> {
  const regular = findFont('Vazirmatn-Regular.ttf');
  const bold = findFont('Vazirmatn-Bold.ttf') || regular;
  if (!regular) throw new Error('فونت وزیرمتن برای خروجی PDF یافت نشد');
  const layout = cards.some((card) => card.headers.length > 6) ? 'landscape' : 'portrait';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout,
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: { Title: 'کارنامه', Author: 'سامانه مدیریت اطلاعات مدرسه' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('Vazir', regular);
    doc.registerFont('Vazir-Bold', bold);

    const drawCard = (card: ReportCardPage, pageBreak: boolean) => {
      if (pageBreak) doc.addPage({ size: 'A4', layout, margin: PAGE_MARGIN });
      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      const tableWidth = pageWidth - PAGE_MARGIN * 2;
      const bottomLimit = pageHeight - PAGE_MARGIN - 16;
      let y = PAGE_MARGIN;
      const colCount = card.headers.length;
      const firstWeight = 1.6;
      const rest = Math.max(colCount - 1, 1);
      const colWidths = colCount <= 1
        ? [tableWidth]
        : [tableWidth * firstWeight / (firstWeight + rest), ...Array.from({ length: colCount - 1 }, () => tableWidth / (firstWeight + rest))];
      const colX = (index: number) => {
        let x = PAGE_MARGIN;
        for (let i = colCount - 1; i > index; i -= 1) x += colWidths[i];
        return x;
      };
      const paintHeading = () => {
        doc.fillColor(BLACK).strokeColor(BLACK).lineWidth(0.6);
        doc.font('Vazir-Bold').fontSize(14);
        doc.text(fa(card.schoolName || 'کارنامه'), PAGE_MARGIN, y, textOpts({ width: tableWidth }));
        y = doc.y + 2;
        doc.font('Vazir-Bold').fontSize(12);
        doc.text(fa(`کارنامه ${card.month}`), PAGE_MARGIN, y, textOpts({ width: tableWidth }));
        y = doc.y + 4;
        doc.font('Vazir').fontSize(9);
        doc.text(fa(`دانش‌آموز: ${card.studentName}`), PAGE_MARGIN, y, textOpts({ width: tableWidth }));
        y = doc.y + 2;
        doc.text(fa(`کلاس: ${card.className}`), PAGE_MARGIN, y, textOpts({ width: tableWidth }));
        y = doc.y + 8;
      };
      const drawHeader = () => {
        doc.font('Vazir-Bold').fontSize(8).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.6);
        card.headers.forEach((cell, index) => {
          doc.text(fa(cell), colX(index) + 3, y + 4, textOpts({ width: colWidths[index] - 6, lineBreak: false }));
        });
        doc.rect(PAGE_MARGIN, y, tableWidth, HEADER_H).stroke();
        let gridX = PAGE_MARGIN;
        for (let i = colCount - 1; i > 0; i -= 1) {
          gridX += colWidths[i];
          doc.moveTo(gridX, y).lineTo(gridX, y + HEADER_H).stroke();
        }
        y += HEADER_H;
      };
      const ensureSpace = (needed: number) => {
        if (y + needed <= bottomLimit) return;
        doc.addPage({ size: 'A4', layout, margin: PAGE_MARGIN });
        y = PAGE_MARGIN;
        paintHeading();
        drawHeader();
      };
      const rowHeight = (cells: string[], widths: number[]) => {
        doc.font('Vazir').fontSize(8);
        const heights = cells.map((cell, index) => doc.heightOfString(fa(cell), {
          width: widths[index] - 6,
          align: 'right',
          features: RTL_FEATURES,
        }));
        return Math.max(ROW_MIN_H, ...heights) + 6;
      };
      paintHeading();
      drawHeader();
      for (const row of card.rows) {
        const rowH = rowHeight(row, colWidths);
        ensureSpace(rowH);
        doc.font('Vazir').fontSize(8).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.35);
        row.forEach((cell, index) => {
          doc.text(fa(cell), colX(index) + 3, y + 3, textOpts({ width: colWidths[index] - 6 }));
        });
        doc.rect(PAGE_MARGIN, y, tableWidth, rowH).stroke();
        let gridX = PAGE_MARGIN;
        for (let i = colCount - 1; i > 0; i -= 1) {
          gridX += colWidths[i];
          doc.moveTo(gridX, y).lineTo(gridX, y + rowH).stroke();
        }
        y += rowH;
      }
      for (const item of card.overall) {
        const nameW = colWidths[0];
        const valueW = Math.max(tableWidth - nameW, nameW);
        const rowH = rowHeight([item.name, item.value], [nameW, valueW]);
        ensureSpace(rowH);
        doc.font('Vazir-Bold').fontSize(8).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.35);
        const nameX = colX(0);
        doc.text(fa(item.name), nameX + 3, y + 3, textOpts({ width: nameW - 6 }));
        doc.font('Vazir').fontSize(8);
        doc.text(fa(item.value), PAGE_MARGIN + 3, y + 3, textOpts({ width: valueW - 6 }));
        doc.rect(PAGE_MARGIN, y, tableWidth, rowH).stroke();
        doc.moveTo(nameX, y).lineTo(nameX, y + rowH).stroke();
        y += rowH;
      }
    };

    cards.forEach((card, index) => drawCard(card, index > 0));
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      doc.font('Vazir').fontSize(7).fillColor(BLACK).strokeColor(BLACK).lineWidth(0.4);
      const footerY = pageHeight - PAGE_MARGIN + 4;
      doc.moveTo(PAGE_MARGIN, pageHeight - PAGE_MARGIN).lineTo(pageWidth - PAGE_MARGIN, pageHeight - PAGE_MARGIN).stroke();
      doc.text(
        fa(`صفحه ${i + 1} از ${range.count}`),
        PAGE_MARGIN,
        footerY,
        textOpts({ width: pageWidth - PAGE_MARGIN * 2, lineBreak: false }),
      );
    }
    doc.end();
  });
}
