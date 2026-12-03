/** Real local document creation: no provider key, upload or executable template. */
export async function buildDocx(content: string): Promise<Uint8Array> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const children = content.split('\n').map(line => {
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    return new Paragraph({
      ...(heading ? { heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][heading[1].length - 1] } : {}),
      children: [new TextRun({ text: heading ? heading[2] : line, font: 'Calibri', size: heading ? 28 : 22 })],
      spacing: { after: 100 },
    });
  });
  return new Uint8Array(await Packer.toArrayBuffer(new Document({ sections: [{ children }] })));
}
export async function buildPdf(content: string, fontBytes: Uint8Array): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const { default: fontkit } = await import('@pdf-lib/fontkit');
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const charset = new Set(font.getCharacterSet());
  if ([...content].some(c => !/\s/.test(c) && !charset.has(c.codePointAt(0)!))) throw new Error('This PDF font cannot represent every character. Download DOCX or Markdown to preserve the full text.');
  let page = pdf.addPage([595.28, 841.89]); let y = 790;
  const writeLine = (text: string, size: number) => {
    if (y < 50) {
      if (pdf.getPageCount() >= 150) throw new Error('This document exceeds 150 PDF pages. Download its text instead.');
      page = pdf.addPage([595.28, 841.89]); y = 790;
    }
    page.drawText(text, { x: 48, y, size, font, color: rgb(.07, .1, .15) }); y -= size * 1.6;
  };
  for (const raw of content.split('\n')) {
    const heading = /^(#{1,3})\s+/.exec(raw); const size = heading ? 15 : 10.5;
    const text = raw.replace(/^#{1,6}\s+/, '').replace(/\t/g, '    ');
    let line = '';
    for (const char of text) {
      if (font.widthOfTextAtSize(line + char, size) > 498) { writeLine(line, size); line = ''; }
      line += char;
    }
    writeLine(line, size);
  }
  return pdf.save();
}
export function pdfFontUrl(): string {
  return new URL('../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff', import.meta.url).href;
}
