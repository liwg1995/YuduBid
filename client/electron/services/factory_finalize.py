"""One local pass over a factory Word copy. Office is controlled by the main process."""
import hashlib
import json
import re
import sys
import unicodedata
import zipfile
from pathlib import Path

import pypdfium2 as pdfium
from docx import Document
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from lxml import etree

from factory_formal_layout import prepare_layout
from factory_pages import inspect_pages, write_cache

MAIN = 'word/document.xml'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def identity(file):
    """No edits to media, text, links, bookmarks, relationships or table structure."""
    with zipfile.ZipFile(file) as z:
        parts = {name: digest(z.read(name)) for name in z.namelist() if name != MAIN}
        xml = etree.fromstring(z.read(MAIN))
    for field in xml.iter(qn('w:fldSimple')):
        if field.get(qn('w:instr'), '').strip().startswith(('PAGEREF _TOC_', 'SEQ Table ', 'SEQ Figure ')):
            for text in field.iter(qn('w:t')):
                text.text = '#'
    protected = {qn('w:' + name) for name in (
        'bookmarkStart', 'bookmarkEnd', 'fldChar', 'fldSimple', 'instrText', 't', 'drawing',
        'gridSpan', 'vMerge', 'br', 'cr', 'tab', 'tr', 'tc', 'tbl', 'sectPr', 'hyperlink', 'numId', 'ilvl')}
    trees = [etree.tostring(node, method='c14n') for tag in ('w:drawing', 'w:sectPr') for node in xml.iter(qn(tag))]
    return parts, trees, [(node.tag, node.text, sorted(node.items())) for node in xml.iter() if node.tag in protected]


def rewrite(src, dst, doc):
    # python-docx's save would recreate other package parts. Preserve them byte for byte.
    body = etree.tostring(doc._element, encoding='UTF-8', xml_declaration=True, standalone=True)
    with zipfile.ZipFile(src) as z, zipfile.ZipFile(dst, 'x') as out:
        for info in z.infolist():
            out.writestr(info, body if info.filename == MAIN else z.read(info))


def compact(value):
    return re.sub(r'[\s\u200b\u00ad]+', '', unicodedata.normalize('NFKC', value))


def text(element):
    return compact(''.join(t.text or '' for t in element.iter(qn('w:t'))))


def prepare(src, dst, code, engine):
    doc = Document(src)
    start = doc._element.body.xml
    prepare_layout(doc, code)
    changes = []
    if start != doc._element.body.xml:
        changes.append('规范表格宽度、边距和分页属性')
    if engine == 'wps':
        from factory_pages import prepare_wps
        changes.extend(prepare_wps(doc))
    for p in doc.paragraphs:
        if p._p.xpath('./w:bookmarkStart[starts-with(@w:name,"_TOC_")]') or p._p.xpath(
                './w:fldSimple[starts-with(@w:instr,"SEQ Table ")]|.//w:drawing'):
            if p.paragraph_format.keep_with_next is not True:
                p.paragraph_format.keep_with_next = True
                if '保持标题与正文、图表与题注相邻' not in changes:
                    changes.append('保持标题与正文、图表与题注相邻')
    rewrite(src, dst, doc)
    if identity(src) != identity(dst):
        raise ValueError('预排版改变了原文或附件，已停止。')
    return {'changes': changes}


def repair(doc, report):
    """Use actual printed breaks. Only move small split tables, never delete content."""
    changes = []
    tables = {}
    for table in doc._element.body.tbl_lst:
        cap = table.getprevious()
        if cap is None or not cap.xpath('./w:fldSimple[starts-with(@w:instr,"SEQ Table ")]'):
            continue
        tables[len(tables) + 1] = (cap, table)
    pages = report['pageChecks']
    # A repeated header and one row at the end of a long matrix look like a
    # separate table. Keep the last three rows together only for that exact break.
    if tables and len(pages) >= 2 and pages[-1]['verticalFill'] <= 20:
        _, last = tables[len(tables)]
        rows = last.tr_lst
        if (len(rows) > 16 and not pages[-1]['images'] and not pages[-1]['tables']
                and text(rows[0]) and text(rows[-1])
                and compact(''.join(pages[-1]['lines'])) == text(rows[0]) + text(rows[-1])
                and compact(''.join(pages[-2]['lines'])).endswith(text(rows[-2]))):
            for row in rows[-3:-1]:
                for p in row.xpath('./w:tc/w:p'):
                    fmt = Paragraph(p, doc).paragraph_format
                    if not fmt.keep_with_next:
                        fmt.keep_with_next = True
                        if not changes:
                            changes.append('表 %d 末三行保持同页' % len(tables))
    for prev, curr in zip(pages, pages[1:]):
        if (not prev['tables'] or curr['images'] or curr['tables']
                or curr['verticalFill'] > 36 or not curr['lines']):
            continue
        number = prev['tables'][-1]
        if number not in tables:
            continue
        cap, tbl = tables[number]
        rows = tbl.tr_lst
        if not 2 <= len(rows) <= 16 or not text(rows[0]):
            continue
        if not compact(''.join(curr['lines'])).startswith(text(rows[0])):
            continue
        preceding = cap.getprevious()
        if preceding is not None and preceding.xpath('./w:bookmarkStart[starts-with(@w:name,"_TOC_")]'):
            cap = preceding
        fmt = Paragraph(cap, doc).paragraph_format
        if not fmt.page_break_before:
            fmt.page_break_before = True
            changes.append('第 %d 页表 %d 与标题整组换页' % (prev['physicalPage'], number))
    return changes


def thumbnails(pdf, folder, code):
    folder.mkdir(exist_ok=True)
    with pdfium.PdfDocument(pdf) as doc:
        for index, page in enumerate(doc, 1):
            bitmap = page.render(scale=400 / max(page.get_size()))
            try:
                bitmap.to_pil().convert('RGB').save(folder / f'{code}-{index}.jpg', quality=83)
            finally:
                bitmap.close()
                page.close()


def check(original, src, pdf, dst, folder, code, iteration):
    if identity(original) != identity(src):
        raise ValueError('复核副本的正文、表格、书签或附件有变化。')
    result = inspect_pages(src, pdf)
    changes = []
    if iteration == 1:
        doc = Document(src)
        changes = repair(doc, result)
        if changes:
            rewrite(src, dst, doc)
    if not changes and (not result['cacheMatches'] or iteration == 1):
        write_cache(src, dst, result)
        changes.append('按实际分页更新目录及题注')
    for item in result['pageChecks']:
        item.pop('lines', None)
    if changes:
        if identity(original) != identity(dst):
            raise ValueError('修复操作改变了文档内容，已停止。')
        return {'changes': changes, 'pages': result['pages']}
    if not result['tocMatches']:
        result['issues'].append('可见目录与正文页码不一致')
    if not result['issues']:
        thumbnails(pdf, folder, code)
    return result


if __name__ == '__main__':
    action, *args = sys.argv[1:]
    if action == 'prepare':
        output = prepare(Path(args[0]), Path(args[1]), args[2], args[3])
    elif action == 'check':
        output = check(*map(Path, args[:5]), args[5], int(args[6]))
    else:
        raise ValueError('未知的文档检查步骤。')
    print(json.dumps(output, ensure_ascii=False, allow_nan=False))
