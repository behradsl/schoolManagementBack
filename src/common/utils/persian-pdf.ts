import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PDFDocument = require('pdfkit');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const reshaper = require('arabic-persian-reshaper');

function rtl(text: string) {
  const converted = reshaper.PersianShaper.convertArabic(String(text ?? ''));
  return converted.split('').reverse().join('');
}

export function buildPersianPdf(options: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
}): Promise<Buffer> {
  const fontPath = path.join(
    process.cwd(),
    'assets',
    'fonts',
    'Vazirmatn-Regular.ttf',
  );
  const hasFont = fs.existsSync(fontPath);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (hasFont) {
      doc.font(fontPath);
    }
    doc.fontSize(16).text(rtl(options.title), { align: 'right' });
    if (options.subtitle) {
      doc.moveDown(0.4);
      doc.fontSize(10).text(rtl(options.subtitle), { align: 'right' });
    }
    doc.moveDown(1);
    const startX = 36;
    const tableWidth = 770;
    const colCount = options.headers.length;
    const colWidth = tableWidth / colCount;
    let y = doc.y;
    const drawRow = (cells: string[], header = false) => {
      if (y > 540) {
        doc.addPage();
        y = 36;
      }
      doc.save();
      doc.rect(startX, y, tableWidth, 22).stroke('#1f3b5b');
      if (header) {
        doc.fillColor('#1f3b5b').rect(startX, y, tableWidth, 22).fill();
        doc.fillColor('#ffffff');
      } else {
        doc.fillColor('#1a1a1a');
      }
      cells.forEach((cell, index) => {
        const x = startX + (colCount - index - 1) * colWidth;
        doc.fontSize(8).text(rtl(cell), x + 4, y + 6, {
          width: colWidth - 8,
          align: 'right',
        });
      });
      doc.restore();
      y += 22;
    };
    drawRow(options.headers, true);
    for (const row of options.rows) {
      drawRow(row);
    }
    doc.end();
  });
}
