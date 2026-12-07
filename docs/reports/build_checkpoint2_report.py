"""Build a report from the reviewed Markdown source.

Run --prepare with standard Python (matplotlib available), then --pdf with
a Python environment that has reportlab. No real graph or transcript is read.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'docs/reports/checkpoint2-graph-rl-review.zh.md'
TEMP = ROOT / 'tmp/pdfs/checkpoint2-review'
OUT = ROOT / 'output/pdf/checkpoint2-graph-rl-review.zh.pdf'


def equation_file(tex: str) -> Path:
    return TEMP / ('equation-' + hashlib.sha256(tex.encode()).hexdigest()[:12] + '.png')


def prepare() -> None:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt

    TEMP.mkdir(parents=True, exist_ok=True)
    text = SOURCE.read_text(encoding='utf-8')
    # Keep formulas readable in the source and high-resolution in the PDF.
    for tex in re.findall(r'\$\$\s*(.*?)\s*\$\$', text, re.S):
        # Mathtext has no boxed macro; the PDF uses a shaded formula panel.
        tex = tex.replace(r'\boxed{R=\frac{2PC}{P+C}=\frac{2W}{n+m}}',
                          r'R=\frac{2PC}{P+C}=\frac{2W}{n+m}')
        original = next(t for t in re.findall(r'\$\$\s*(.*?)\s*\$\$', text, re.S)
                        if t.replace(r'\boxed{R=\frac{2PC}{P+C}=\frac{2W}{n+m}}',
                                     r'R=\frac{2PC}{P+C}=\frac{2W}{n+m}') == tex)
        fig = plt.figure(figsize=(8, .65), dpi=220)
        fig.patch.set_facecolor('#F2F6FA')
        fig.text(.5, .5, '$' + tex + '$', ha='center', va='center', fontsize=16,
                 color='#17384E')
        fig.savefig(equation_file(original), dpi=220, bbox_inches='tight',
                    pad_inches=.10, facecolor=fig.get_facecolor())
        plt.close(fig)
    for stem, title, caption in [
        ('checkpoint2-anonymous-graph', 'Anonymous Information Graph Diagram', 'Synthetic diagram. Solid lines show semantic relations; dashed lines show retrieval or record links; contains no real source text.'),
        ('checkpoint2-graph-exploration', 'Graph Operations and RL Feedback Loop', 'Synthetic diagram. Phase 1 fixes candidate discovery and trains select/stop; Phase 2 learns graph exploration.'),
    ]:
        src = (ROOT / 'figures' / (stem + '.mmd')).read_text(encoding='utf-8')
        (ROOT / 'figures' / (stem + '.md')).write_text(
            '# ' + title + '\n\n' + caption + '\n\n```mermaid\n' + src.rstrip() + '\n```\n',
            encoding='utf-8')
    print('Prepared formula images and editable Mermaid wrappers.')


def build_pdf() -> None:
    from PIL import Image as PILImage
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table,
                                   TableStyle, Image, PageBreak, KeepTogether)

    pdfmetrics.registerFont(TTFont('CJK', r'C:\Windows\Fonts\msyh.ttc', subfontIndex=0))
    pdfmetrics.registerFont(TTFont('CJKBold', r'C:\Windows\Fonts\msyhbd.ttc', subfontIndex=0))
    pdfmetrics.registerFontFamily('CJK', normal='CJK', bold='CJKBold', italic='CJK', boldItalic='CJKBold')
    ink, muted, accent = colors.HexColor('#203346'), colors.HexColor('#5C6E7D'), colors.HexColor('#245675')
    width = A4[0] - 92
    base = dict(fontName='CJK', fontSize=9.5, leading=15.6, textColor=ink,
                wordWrap='CJK', spaceAfter=8, allowWidows=0, allowOrphans=0)
    styles = {
        'p': ParagraphStyle('Body', **base),
        'small': ParagraphStyle('Small', **{**base, 'fontSize':8.0, 'leading':12.2, 'spaceAfter':5}),
        'title': ParagraphStyle('Title', fontName='CJKBold', fontSize=23, leading=32,
                                textColor=accent, spaceAfter=10, wordWrap='CJK'),
        'h2': ParagraphStyle('H2', fontName='CJKBold', fontSize=16, leading=24,
                             textColor=accent, spaceBefore=3, spaceAfter=12, keepWithNext=True,
                             wordWrap='CJK'),
        'h3': ParagraphStyle('H3', fontName='CJKBold', fontSize=10, leading=15,
                             textColor=accent, spaceBefore=5, spaceAfter=6, keepWithNext=True,
                             wordWrap='CJK'),
        'cell': ParagraphStyle('Cell', **{**base, 'fontSize':8.4, 'leading':13.4, 'spaceAfter':0}),
        'head': ParagraphStyle('Head', **{**base, 'fontName':'CJKBold', 'fontSize':8.5,
                                         'leading':13.4, 'spaceAfter':0, 'textColor':colors.white}),
        'caption': ParagraphStyle('Caption', **{**base, 'fontSize':8.2, 'leading':12.8,
                                               'textColor':muted, 'spaceAfter':9}),
    }

    def inline(value: str) -> str:
        # Source contains only reviewed Markdown, not raw negotiation content.
        value = html.escape(value)
        value = re.sub(r'\[([^\]]+)\]\((https?://[^\s)]+)\)',
                       lambda m: '<link href="' + m[2] + '" color="#245675">' + m[1] + '</link>', value)
        value = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', value)
        value = re.sub(r'`([^`]+)`', r'\1', value)
        return value

    def picture(path: Path, max_height: float, formula=False):
        with PILImage.open(path) as im:
            iw, ih = im.size
        scale = min(width / iw, max_height / ih)
        if formula:
            scale = min((width - 18) / iw, max_height / ih)
        img = Image(str(path), width=iw * scale, height=ih * scale)
        img.hAlign = 'CENTER'
        if formula:
            t = Table([[img]], colWidths=[width])
            t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,-1),colors.HexColor('#F2F6FA')),
                                   ('LEFTPADDING',(0,0),(-1,-1),6),('RIGHTPADDING',(0,0),(-1,-1),6),
                                   ('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
            return t
        return img

    def make_table(rows):
        n = len(rows[0])
        if n == 2:
            proportions = [.27,.73]
        elif n == 3:
            proportions = [.22,.37,.41]
        else:
            proportions = [.25] * 4
        body = [[Paragraph(inline(c),styles['head'] if ri==0 else styles['cell'])
                 for c in row] for ri,row in enumerate(rows)]
        t = Table(body,colWidths=[width*x for x in proportions],repeatRows=1,hAlign='LEFT')
        commands=[('VALIGN',(0,0),(-1,-1),'TOP'),('BACKGROUND',(0,0),(-1,0),accent),
                  ('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),
                  ('TOPPADDING',(0,0),(-1,-1),6),('BOTTOMPADDING',(0,0),(-1,-1),6),
                  ('LINEBELOW',(0,0),(-1,0),.6,accent),
                  ('LINEBELOW',(0,1),(-1,-1),.4,colors.HexColor('#D7E0E7'))]
        for ri in range(1,len(rows)):
            if ri % 2: commands.append(('BACKGROUND',(0,ri),(-1,ri),colors.HexColor('#F3F6F8')))
        t.setStyle(TableStyle(commands))
        return t

    lines=SOURCE.read_text(encoding='utf-8').splitlines()
    story=[]; i=0; section=0; refs=False
    while i < len(lines):
        line=lines[i].strip()
        if not line: i+=1;continue
        if line == '<!-- pagebreak -->':
            story.append(PageBreak()); i+=1; continue
        if line == '$$':
            block=[];i+=1
            while i<len(lines) and lines[i].strip() != '$$':block.append(lines[i]);i+=1
            tex='\n'.join(block).strip();i+=1
            story.extend([picture(equation_file(tex),32,True),Spacer(1,8)])
            continue
        if line.startswith('|'):
            rows=[]
            while i<len(lines) and lines[i].strip().startswith('|'):
                cells=[c.strip() for c in lines[i].strip().strip('|').split('|')]
                if not all(re.fullmatch(r':?-+:?',c.replace(' ','')) for c in cells): rows.append(cells)
                i+=1
            story.extend([make_table(rows),Spacer(1,9)]);continue
        image_match=re.fullmatch(r'!\[([^\]]+)\]\(([^)]+)\)',line)
        if image_match:
            path=(SOURCE.parent/image_match[2]).resolve()
            max_height=430 if 'exploration' in path.stem else 300
            story.extend([picture(path,max_height),Spacer(1,8)])
            i+=1;continue
        if line.startswith('### '):
            refs=True;story.append(Paragraph(inline(line[4:]),styles['h3']));i+=1;continue
        if line.startswith('## '):
            section+=1;story.append(Paragraph(inline(line[3:]),styles['h2']));i+=1;continue
        if line.startswith('# '):
            story.append(Paragraph(inline(line[2:]),styles['title']));i+=1;continue
        para=[line];i+=1
        while i<len(lines) and lines[i].strip() and not lines[i].lstrip().startswith(('#','|','$$','<!--','![')):
            para.append(lines[i].strip());i+=1
        text=' '.join(para)
        style=styles['small'] if refs else styles['caption'] if text.startswith(('Figure ', 'Fig. ')) else styles['p']
        story.append(Paragraph(inline(text),style))

    def page_chrome(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor('#D7E0E7'))
        canvas.setLineWidth(.6);canvas.line(46, A4[1]-37,A4[0]-46,A4[1]-37)
        canvas.setFont('CJK',8)
        canvas.setFillColor(muted)
        canvas.drawString(46,A4[1]-27,'Research Design / Checkpoint 2 -> Anonymous Graph -> RL Control')
        canvas.drawString(46,25,'2026-11-18  |  Synthetic illustrative diagrams; contains no real negotiation transcripts')
        canvas.drawRightString(A4[0]-46,25,str(doc.page))
        canvas.restoreState()

    OUT.parent.mkdir(parents=True,exist_ok=True)
    doc=SimpleDocTemplate(str(OUT),pagesize=A4,rightMargin=46,leftMargin=46,
                          topMargin=51,bottomMargin=43,title='From Skill Editing to Anonymous Information Graph Control',
                          author='Research Design Report',subject='Checkpoint 2 Reflection, Graph Pipeline, and Lightweight RL Training')
    doc.build(story,onFirstPage=page_chrome,onLaterPages=page_chrome)
    print('Built',OUT)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--prepare',action='store_true')
    parser.add_argument('--pdf',action='store_true')
    args=parser.parse_args()
    if args.prepare:prepare()
    if args.pdf:build_pdf()
