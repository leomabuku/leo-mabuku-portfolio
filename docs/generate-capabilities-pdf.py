"""Renders docs/leo-studio-capabilities.md to a print-ready PDF."""
import pathlib
import re

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    BaseDocTemplate,
    CondPageBreak,
    Frame,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

DOCS = pathlib.Path(__file__).resolve().parent
SRC = DOCS / 'leo-studio-capabilities.md'
OUT = DOCS / 'leo-studio-capabilities.pdf'

INK = colors.HexColor('#10161f')
MUTED = colors.HexColor('#56637a')
ACCENT = colors.HexColor('#0f6f7a')
SOFT = colors.HexColor('#e6f3f4')
RULE = colors.HexColor('#dde3ec')
DARK = colors.HexColor('#0a1520')
TEAL = colors.HexColor('#7fd3dd')

body = ParagraphStyle('body', fontName='Helvetica', fontSize=9.6, leading=14.2, textColor=INK, spaceAfter=5)
h2s = ParagraphStyle('h2', fontName='Helvetica-Bold', fontSize=15, leading=18, textColor=INK, spaceBefore=14, spaceAfter=6)
h3s = ParagraphStyle('h3', fontName='Helvetica-Bold', fontSize=11.4, leading=14,
                     textColor=colors.HexColor('#16323f'), spaceBefore=10, spaceAfter=4)
h4s = ParagraphStyle('h4', fontName='Helvetica-Bold', fontSize=10, leading=13, textColor=INK, spaceBefore=7, spaceAfter=3)
lis = ParagraphStyle('li', parent=body, leftIndent=12, bulletIndent=2, spaceAfter=3)
lis2 = ParagraphStyle('li2', parent=body, leftIndent=26, bulletIndent=14, spaceAfter=2.5,
                      fontSize=9.3, leading=13.4)
meta = ParagraphStyle('meta', parent=body, fontSize=8.8, leading=13, textColor=MUTED,
                      spaceAfter=10)
cell = ParagraphStyle('cell', fontName='Helvetica', fontSize=8.3, leading=11.4, textColor=INK)
cellh = ParagraphStyle('cellh', fontName='Helvetica-Bold', fontSize=8.1, leading=11, textColor=colors.HexColor('#0b4a52'))


def inline(text):
    text = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    text = re.sub(r'`([^`]+)`', r'<font name="Courier" color="#0b4a52">\1</font>', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'<b>\1</b>', text)
    text = re.sub(r'(?<!\w)\*([^*]+)\*(?!\w)', r'<i>\1</i>', text)
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'<link href="\2" color="#0f6f7a">\1</link>', text)
    return text.replace('\\|', '|').replace('\\*', '*').replace('\\_', '_')


def build_table(rows):
    width = 170 * mm
    ncols = len(rows[0])
    if ncols == 2:
        widths = [width * 0.30, width * 0.70]
    elif ncols == 3 and rows[0][0].lower() == 'provider':
        widths = [width * 0.24, width * 0.46, width * 0.30]
    elif ncols == 3 and rows[0][0].lower() in ('route', 'section'):
        widths = [width * 0.40, width * 0.14, width * 0.46]
    elif ncols == 3 and rows[0][0].lower() == 'variable / binding':
        widths = [width * 0.34, width * 0.22, width * 0.44]
    elif ncols == 3:
        widths = [width * 0.36, width * 0.22, width * 0.42]
    elif ncols == 4:
        widths = [width * 0.28, width * 0.30, width * 0.16, width * 0.26]
    else:
        widths = [width / ncols] * ncols
    data = [[Paragraph(inline(c), cellh if i == 0 else cell) for c in row] for i, row in enumerate(rows)]
    table = Table(data, colWidths=widths, repeatRows=1, hAlign='LEFT')
    table.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ('LINEBELOW', (0, 0), (-1, -1), 0.4, RULE),
        ('BACKGROUND', (0, 0), (-1, 0), SOFT),
        ('LINEBELOW', (0, 0), (-1, 0), 0.7, colors.HexColor('#bcd9dd')),
    ]))
    return table


lines = SRC.read_text().split('\n')
story = []
title = 'Leo Studio'
i = 0

while i < len(lines):
    line = lines[i]

    if line.startswith('# ') and title == 'Leo Studio':
        title = line[2:].strip()
        i += 1
        continue

    if re.match(r'^\|[\s:|-]+\|$', line.strip()):
        i += 1
        continue

    if line.startswith('|'):
        rows = []
        while i < len(lines) and lines[i].startswith('|'):
            if not re.match(r'^\|[\s:|-]+\|$', lines[i].strip()):
                rows.append([c.strip() for c in lines[i].strip().strip('|').split('|')])
            i += 1
        if rows:
            story.append(Spacer(1, 2))
            story.append(build_table(rows))
            story.append(Spacer(1, 7))
        continue

    if line.startswith('```'):
        i += 1
        buf = []
        while i < len(lines) and not lines[i].startswith('```'):
            buf.append(lines[i])
            i += 1
        i += 1
        pre = ParagraphStyle('pre', fontName='Courier', fontSize=8, leading=11, textColor=INK,
                             backColor=colors.HexColor('#f4f6fa'), borderPadding=(5, 4, 5, 4))
        story.append(Paragraph('<br/>'.join(inline(x).replace(' ', '&nbsp;') for x in buf), pre))
        story.append(Spacer(1, 6))
        continue

    if line.startswith('---'):
        if not any(l.strip().startswith('*Written') for l in lines[i:]):
            story.append(Spacer(1, 2))
            story.append(Table([['']], colWidths=[170 * mm],
                               style=TableStyle([('LINEABOVE', (0, 0), (-1, -1), 0.5, RULE)])))
            story.append(Spacer(1, 1))
        i += 1
        continue
    if False:
        story.append(Spacer(1, 2))
        story.append(Table([['']], colWidths=[170 * mm],
                           style=TableStyle([('LINEABOVE', (0, 0), (-1, -1), 0.5, RULE)])))
        story.append(Spacer(1, 1))
        i += 1
        continue

    if line.startswith('### '):
        story.append(Paragraph(inline(line[4:]), h4s))
        i += 1
        continue
    if line.startswith('## '):
        story.append(CondPageBreak(58 * mm))
        story.append(Paragraph(inline(line[3:]), h2s))
        i += 1
        continue

    if re.match(r'^\s*(- |\d+\.\s)', line):
        n = 0
        while i < len(lines) and re.match(r'^\s*(- |\d+\.\s)', lines[i]):
            raw = lines[i]
            nested = raw.startswith('  ')
            ordered = bool(re.search(r'\d+\.\s', raw[:6]))
            text = re.sub(r'^\s*(\d+\.\s|-\s)', '', raw)
            i += 1
            # Indented continuation of this item, but not the start of the next one.
            while i < len(lines) and lines[i].startswith('    ') and lines[i].strip() \
                    and not re.match(r'^\s*(- |\d+\.\s)', lines[i]):
                text += ' ' + lines[i].strip()
                i += 1
            if nested:
                story.append(Paragraph(inline(text), lis2, bulletText='–'))
            elif ordered:
                n += 1
                story.append(Paragraph(inline(text), lis, bulletText=f'{n}.'))
            else:
                story.append(Paragraph(inline(text), lis, bulletText='•'))
        story.append(Spacer(1, 4))
        continue

    if not line.strip():
        i += 1
        continue

    buf = [line]
    i += 1
    while i < len(lines) and lines[i].strip() and not re.match(
        r'^(#|\||- |\d+\.\s|```|---)|^\s+(- |\d+\.\s)', lines[i]
    ):
        buf.append(lines[i])
        i += 1
    joined = ' '.join(buf)
    if joined.startswith('**Site:**'):
        story.append(Paragraph(inline(joined), meta))
    else:
        story.append(Paragraph(inline(joined), body))


def cover(canvas, _doc):
    canvas.saveState()
    w, h = A4
    canvas.setFillColor(DARK)
    canvas.rect(0, 0, w, h, stroke=0, fill=1)
    canvas.setFillColor(colors.HexColor('#10293a'))
    canvas.rect(0, h * 0.30, w, h * 0.70, stroke=0, fill=1)
    canvas.setFillColor(ACCENT)
    canvas.rect(0, 0, w, h * 0.045, stroke=0, fill=1)

    canvas.setFillColor(TEAL)
    canvas.setFont('Helvetica', 8.5)
    canvas.drawString(22 * mm, h - 32 * mm, 'L E O   M A B U K U   ·   L E O M A B U K U . M E')

    canvas.setFillColor(colors.white)
    canvas.setFont('Helvetica-Bold', 32)
    canvas.drawString(22 * mm, h - 58 * mm, 'Leo Studio')
    canvas.setFont('Helvetica-Bold', 20)
    canvas.drawString(22 * mm, h - 70 * mm, 'Capability Reference')

    canvas.setFillColor(colors.HexColor('#b9cfdd'))
    canvas.setFont('Helvetica', 11.5)
    for n, text in enumerate([
        'What the private control room for this portfolio can do today:',
        'every section, every field, every limit, and what to build next.',
    ]):
        canvas.drawString(22 * mm, h - 88 * mm - n * 6 * mm, text)

    canvas.setStrokeColor(colors.HexColor('#2b4a5c'))
    canvas.setLineWidth(0.6)
    canvas.line(22 * mm, 46 * mm, w - 22 * mm, 46 * mm)

    facts = [
        ('VERSION', 'master · b0d0f85'),
        ('DATE', '3 December 2026'),
        ('STACK', 'Cloudflare Pages · D1 · R2 · KV · Workers AI'),
        ('MODELS WIRED', '19 across 8 providers'),
    ]
    for n, (key, value) in enumerate(facts):
        x = 22 * mm + (n % 2) * 85 * mm
        y = 36 * mm - (n // 2) * 14 * mm
        canvas.setFillColor(TEAL)
        canvas.setFont('Helvetica', 7)
        canvas.drawString(x, y + 5 * mm, key)
        canvas.setFillColor(colors.HexColor('#eaf3f8'))
        canvas.setFont('Helvetica-Bold', 9.5)
        canvas.drawString(x, y, value)
    canvas.restoreState()


def page_furniture(canvas, _doc):
    canvas.saveState()
    w, _h = A4
    canvas.setStrokeColor(RULE)
    canvas.setLineWidth(0.5)
    canvas.line(20 * mm, 14 * mm, w - 20 * mm, 14 * mm)
    canvas.setFillColor(MUTED)
    canvas.setFont('Helvetica', 7.5)
    canvas.drawString(20 * mm, 9.5 * mm, 'Leo Studio — Capability Reference')
    canvas.drawRightString(w - 20 * mm, 9.5 * mm, str(canvas.getPageNumber() - 1))
    canvas.restoreState()


doc = BaseDocTemplate(
    str(OUT),
    pagesize=A4,
    leftMargin=20 * mm,
    rightMargin=20 * mm,
    topMargin=17 * mm,
    bottomMargin=20 * mm,
    title='Leo Studio — Capability Reference',
    author='Leo Mabuku',
    subject='What Leo Studio can do, as built',
)
frame = Frame(20 * mm, 18 * mm, 170 * mm, 253 * mm, id='body')
doc.addPageTemplates([
    PageTemplate(id='cover', frames=[Frame(20 * mm, 18 * mm, 170 * mm, 253 * mm)], onPage=cover),
    PageTemplate(id='later', frames=[frame], onPage=page_furniture),
])

doc.build([NextPageTemplate('later'), PageBreak()] + story)
print('wrote', OUT, OUT.stat().st_size, 'bytes')
