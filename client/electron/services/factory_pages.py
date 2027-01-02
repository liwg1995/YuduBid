"""Check the factory's DOCX against an actual Word/WPS PDF, without editing either file.

pageChecks[*].lines is transient text for the layout pass. Do not persist it.
Office may update fields for printing but leave the DOCX caches untouched, so
tocMatches and cacheMatches must both be true at the end of the review.
"""
from collections import Counter
from io import BytesIO
from pathlib import Path
import re
import unicodedata
from zipfile import ZipFile

from docx.shared import Pt
from docx.text.paragraph import Paragraph
from lxml import etree as ET
from PIL import Image, ImageChops, ImageStat
import pypdfium2 as pdfium


W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
BLIP = '{http://schemas.openxmlformats.org/drawingml/2006/main}blip'
EMBED = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'
DOCUMENT = 'word/document.xml'


def _norm(text):
    return re.sub(r'[\s\xad\u200b\u200e\u200f\ufeff]+', '', unicodedata.normalize('NFKC', text))


def _text(element):
    return ''.join(t.text or '' for t in element.iter(W + 't'))


def _xml(package, part):
    return ET.fromstring(package.read(part), ET.XMLParser(resolve_entities=False, no_network=True))


def _fields(root):
    """Collect generated simple fields in document order. Ignore unrelated fields."""
    refs, captions = [], {'Table': [], 'Figure': []}
    for field in root.iter(W + 'fldSimple'):
        command = field.get(W + 'instr', '').split()
        if not command or command[0] not in ('PAGEREF', 'SEQ'):
            continue
        values = list(field.iter(W + 't'))
        if len(values) != 1 or not re.fullmatch(r'[0-9?]*', values[0].text or ''):
            raise ValueError('文档的目录或题注域含非标准内容，已停止更新。')
        if len(command) >= 2 and command[0] == 'SEQ' and command[1] in captions:
            captions[command[1]].append(values[0])
        elif len(command) >= 2 and command[0] == 'PAGEREF':
            title = ''.join(_text(r) for r in field.getparent().findall(W + 'r'))
            if not _norm(title) or not re.fullmatch(r'_TOC_\d+', command[1]):
                raise ValueError('目录标题或书签名称无效。')
            refs.append((command[1], title, values[0]))
        else:
            raise ValueError('目录或题注域指令与工厂模板不符。')
    markers = [b for b in root.iter(W + 'bookmarkStart') if b.get(W + 'name', '').startswith('_TOC_')]
    names = [r[0] for r in refs]
    if not refs or len(names) != len(set(names)) or names != [b.get(W + 'name') for b in markers]:
        raise ValueError('目录域与正文书签的数量或顺序不符。')
    return refs, captions, markers[0].getparent()


def _updates(refs, captions, headings):
    if len(refs) != len(headings):
        raise ValueError('目录条数与分页结果不符。')
    for (_, title, value), heading in zip(refs, headings):
        page = heading.get('page')
        if title != heading.get('title') or type(page) is not int or page < 1:
            raise ValueError('目录标题或页码与分页结果不符。')
        yield value, str(page)
    for fields in captions.values():
        for index, value in enumerate(fields, 1):
            yield value, str(index)


def write_cache(src: Path, dst: Path, report: dict):
    """Write only cached PAGEREF/SEQ text to a new DOCX. Preserve editable fields."""
    with ZipFile(src) as package:
        root = _xml(package, DOCUMENT)
        refs, captions, _ = _fields(root)
        for value, expected in _updates(refs, captions, report['headings']):
            value.text = expected
        updated = ET.tostring(root, encoding='UTF-8', xml_declaration=True, standalone=True)
        with ZipFile(dst, 'x') as out:
            for item in package.infolist():
                out.writestr(item, updated if item.filename == DOCUMENT else package.read(item))


def prepare_wps(doc) -> list[str]:
    """Keep the generated title, organisation and date together on the cover.

    The reference template reserves 170 pt before the title and 235 pt before
    the organisation. WPS uses taller font metrics, spilling the date to page 2.
    Limit only these two existing gaps on the factory's recognised cover.
    """
    front = doc._element.body[:6]
    if (len(front) != 6 or front[0].tag != W + 'tbl' or
            not _norm(_text(front[0])).startswith('编号:') or
            any(p.tag != W + 'p' for p in front[1:]) or _norm(_text(front[5])) != '签署页'):
        return []
    changed = False
    for paragraph, limit in [(front[1], 2800), (front[3], 3700)]:
        space = paragraph.find(W + 'pPr/' + W + 'spacing')
        if space is not None and int(space.get(W + 'before', 0)) > limit:
            space.set(W + 'before', str(limit))
            changed = True
    actions = ['收紧 WPS 封面的段前留白，保持编制单位与日期同页'] if changed else []
    # The STN and SRS templates use empty, formatted runs at the end of
    # the TOC. Preserve every run, bookmark and section marker.
    ends = doc._element.body.xpath(
        './w:p[w:r/w:instrText[starts-with(normalize-space(.), "TOC ")]]'
        '/following-sibling::w:p[w:r/w:fldChar[@w:fldCharType="end"]][1]')
    if len(ends) != 1 or len(ends[0]) != 1 or len(ends[0][0]) != 1:
        return actions
    marker = ends[0]
    blanks = [marker]
    while (marker := marker.getnext()) is not None and marker.tag == W + 'p':
        if marker.xpath('./*[not(self::w:pPr or self::w:r or self::w:bookmarkStart or self::w:bookmarkEnd)]'
                        ' | ./w:r/*[not(self::w:rPr)]'):
            break
        blanks.append(marker)
        if marker.xpath('./w:pPr/w:sectPr'):
            resized = False
            for node in blanks:
                fmt = Paragraph(node, doc).paragraph_format
                if fmt.line_spacing != Pt(1):
                    fmt.line_spacing = Pt(1)
                    fmt.space_before = fmt.space_after = Pt(0)
                    resized = True
            if resized:
                actions.append('压缩 WPS 目录末尾空行')
            break
    return actions


def _roman(n):
    text = ''
    for value, symbol in ((100, 'c'), (90, 'xc'), (50, 'l'), (40, 'xl'), (10, 'x'),
                          (9, 'ix'), (5, 'v'), (4, 'iv'), (1, 'i')):
        count, n = divmod(n, value)
        text += symbol * count
    return text


def _page_text(page, boxes):
    tp = page.get_textpage()
    try:
        width = page.get_width()
        boxes.extend(tp.get_rect(i) for i in range(tp.count_rects()))
        # Some drivers put the footer first in the text stream, others last.
        # Limit extraction to the area above the actual centred page number.
        # Word Mac puts the footer at about 60 pt, WPS Mac around 70 pt.
        # WPS exposes a separate box for every glyph, including Roman numerals.
        low = [b for b in boxes if width * .35 < b[0] < b[2] < width * .65 and b[1] < 76]
        baseline = min((b[1] for b in low), default=0)
        foot = [b for b in low if b[1] < baseline+4]
        top = max((b[3] for b in foot), default=0)
        number = _norm(tp.get_text_bounded(left=width * .35, right=width * .65,
                                           top=top + .5, bottom=1)).lower() if foot else ''
        text = tp.get_text_bounded(bottom=top + .5)
        return number, [line.strip() for line in text.splitlines() if line.strip()], foot
    finally:
        tp.close()


def _headings(body, refs):
    # WPS can join the final table cell to the heading on the next line.
    # Require a boundary before the section number so 1.2 cannot match 11.2.
    result = []
    lines = iter((row['physicalPage'], raw) for row in body for raw in row['lines'])
    for index, (_, title, _) in enumerate(refs, 1):
        wanted = _norm(title)
        candidate, start = '', None
        for page, raw in lines:
            line = _norm(raw)
            if page != start or not wanted.startswith(candidate + line):
                candidate, start = '', page
            if line and wanted.startswith(candidate + line):
                candidate += line
            elif line.endswith(wanted) and any(_norm(raw[i+1:]) == wanted for i, c in enumerate(raw) if c.isspace()):
                candidate = wanted
            if candidate == wanted:
                result.append(dict(title=title, physicalPage=page, page=page-body[0]['physicalPage']+1))
                break
        else:
            raise ValueError(f'PDF 正文未找到第 {index} 项目录对应的完整标题，无法安全回写页码。')
    return result


def _toc_checked(front, headings):
    # A line can wrap across the page. Leaders may be vector graphics in WPS.
    text = _norm(''.join(''.join(row['lines']) for row in front))
    titles = [_norm(h['title']) for h in headings]
    start = text.find('目录' + titles[0])
    if start < 0:
        return 0
    remaining = text[start+2:]
    matches = 0
    for i, heading in enumerate(headings):
        boundary = re.escape(titles[i+1]) if i+1 < len(titles) else '$'
        match = re.match(re.escape(titles[i]) + r'[.·⋅。…‥]*([0-9]+|[?]+)(?=' + boundary + ')', remaining)
        if not match:
            break
        if match[1] == str(heading['page']):
            matches += 1
        remaining = remaining[match.end():]
    return matches


def _canonical(text):
    return ''.join(c for c in _norm(text) if c.isalnum())


def _check_front(root, front):
    # The factory's cover, signatures and revision table each occupy exactly
    # one page before the TOC. A different document can have the same TOC.
    body = root.find(W + 'body')
    if len(front) < 4 or body is None or len(body) < 12:
        raise ValueError('封面、签署页、变更记录或目录不完整。')
    blocks = (body[:5], body[5:10], body[10:12])
    labels = ('封面', '签署页', '文件变更记录')
    for label, group, row in zip(labels, blocks, front):
        expected = _canonical(''.join(_text(part) for part in group))
        if not expected or expected != _canonical(''.join(row['lines'])):
            row['issues'].append(label + '与文档不符')


def _paragraphs(root, first, body):
    # Compare occurrence counts after stripping punctuation and whitespace;
    # PDF text can contain extra repeated table headers and auto numbering.
    content = _canonical(''.join(''.join(p['lines']) for p in body))
    paragraphs = Counter()
    started = False
    for p in root.iter(W + 'p'):
        started = started or p is first
        if started:
            text = _canonical(_text(p))
            if len(text) >= 2:
                paragraphs[text] += 1
    if not paragraphs:
        raise ValueError('未找到可与 PDF 核对的文档正文。')
    missing = sum(max(0, count - content.count(text)) for text, count in paragraphs.items())
    return sum(paragraphs.values()), missing


def _overlap(a, b):
    return min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])


def _collision(boxes):
    visible = sorted(b for b in boxes if b[2]-b[0] > 2 and b[3]-b[1] > 2)
    for i, a in enumerate(visible):
        for j in range(i+1, len(visible)):
            b = visible[j]
            if b[0] >= a[2]:
                break
            dx, dy = _overlap(a, b)
            if dx > max(2, min(a[2]-a[0], b[2]-b[0]) * .35) and dy > max(2, min(a[3]-a[1], b[3]-b[1]) * .35):
                return True
    return False


def _pictures(package, root):
    ids = [obj.get(EMBED) for obj in root.iter(BLIP)]
    if not ids:
        return []
    rels = _xml(package, 'word/_rels/document.xml.rels')
    names = {r.get('Id'): 'word/' + r.get('Target') for r in rels if r.get('Type', '').endswith('/image')}
    if any(key not in names for key in ids):
        raise ValueError('文档包含未能定位的嵌入图片。')
    return [names[key] for key in ids]


def _image_match(source, obj, bounds, issues):
    with Image.open(BytesIO(source)) as file:
        original = file.convert('RGB')
    bitmap = obj.get_bitmap()
    try:
        exported = bitmap.to_pil().convert('RGB')
    finally:
        bitmap.close()
    left, bottom, right, top = bounds
    if top <= bottom or abs((right-left)/(top-bottom) * original.height/original.width - 1) > .01:
        issues.append('图片宽高比异常')
    if original.size == exported.size and original.tobytes() == exported.tobytes():
        return True
    # Windows Word and WPS may recompress or resample images. Compare at a
    # common size, so a print-optimised image is not reported as missing.
    a, b = [im.resize((192, 192), Image.Resampling.LANCZOS) for im in (original, exported)]
    error = max(ImageStat.Stat(ImageChops.difference(a, b)).mean)
    if error > 6 or (a.getextrema() != b.getextrema() and all(lo == hi for lo, hi in b.getextrema())):
        issues.append('图片与文档原图差异过大')
    return False


def _raster(page, issues):
    # Render all pages, including pages that contain no extractable text.
    width, height = page.get_size()
    if not (140 < width < 4000 and 140 < height < 4000):
        raise ValueError('PDF 页面尺寸异常。')
    bitmap = page.render(scale=1, grayscale=True)
    try:
        ink = bitmap.to_pil().point(lambda v: 255 if v < 143 else 0)
    finally:
        bitmap.close()
    edge = ink.getbbox()
    if edge and min(edge[0], edge[1], width-edge[2], height-edge[3]) < 10:
        issues.append('页面边缘存在墨迹')
    # A WPS footer may reach 80 pt above the page edge. Exclude its ink
    # from the body height so a short continuation table is still detected.
    body = ink.crop((0, 40, ink.width, ink.height-83))
    content = body.getbbox()
    if not content:
        issues.append('正文区域无内容')
        return 0
    return round((content[3]-content[1]) * 100 / body.height)


def _page(page, index, package, sources, offset):
    issues, boxes = [], []
    width, height = page.get_size()
    footer, lines, foot = _page_text(page, boxes)
    text = _norm(''.join(lines))
    if '\ufffd' in text or '□' in text:
        issues.append('疑似缺字')
    if _collision(boxes):
        issues.append('文字矩形重叠')
    objects = sorted(page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_IMAGE]),
                     key=lambda obj: -obj.get_bounds()[3])
    images = [obj.get_bounds() for obj in objects]
    matches = 0
    for j, obj in enumerate(objects):
        if offset+j < len(sources):
            matches += _image_match(package.read(sources[offset+j]), obj, images[j], issues)
    if not text and not images:
        issues.append('空白页')
    if any(l < 15 or b < 15 or r > width-15 or t > height-15 for l, b, r, t in boxes+images):
        issues.append('内容越出安全边距')
    if any(min(_overlap(b, im)) > 2 for im in images for b in boxes):
        issues.append('图文重叠')
    if any(min(_overlap(im, other)) > 2 for i, im in enumerate(images) for other in images[:i]):
        issues.append('图片重叠')
    body = [b for b in boxes+images if b not in foot]
    gap = round(min(b[1] for b in body) - max(b[3] for b in foot), 1) if body and foot else None
    if gap is not None and gap < 7:
        issues.append('正文疑似侵入页脚')
    return dict(physicalPage=index, pageNumber=footer, textLength=len(text), lines=lines, notes=[],
                issues=issues, tables=[], figures=[], images=len(images), pixelMatches=matches,
                verticalFill=_raster(page, issues), footerGapPt=gap)


def _check_body(body, root, headings):
    headers = set()
    for table in root.iter(W + 'tbl'):
        rows = table.findall(W + 'tr')
        if len(rows) > 1 and rows[0].find(W + 'trPr/' + W + 'tblHeader') is not None:
            headers.add(_norm(_text(rows[0])))
    titles = {_norm(h['title']) for h in headings}
    for row in body:
        lines = row['lines']
        text = _norm(''.join(lines))
        for line in lines:
            match = re.match(r'^(图|表)\s*(\d+)', line)
            if match:
                row['figures' if match[1] == '图' else 'tables'].append(int(match[2]))
        if row['images'] != len(row['figures']):
            row['issues'].append('图与图题未配对')
        if any(header and text.endswith(header) for header in headers):
            row['issues'].append('页末孤立表头')
        if lines and (_norm(lines[-1]) in titles or re.match(r'^表\s*\d+', lines[-1])):
            row['issues'].append('页末孤立标题或表题')
        if len(text) < 70 and not row['images']:
            row['notes'].append('内容较少')
        if row['verticalFill'] < 22:
            row['notes'].append('正文纵向覆盖不足 22%')


def inspect_pages(docx: Path, pdf: Path) -> dict:
    with ZipFile(docx) as package, pdfium.PdfDocument(pdf) as document:
        root = _xml(package, DOCUMENT)
        refs, captions, first = _fields(root)
        sources = _pictures(package, root)
        rows, total = [], 0
        for index, page in enumerate(document, 1):
            try:
                row = _page(page, index, package, sources, total)
            finally:
                page.close()
            rows.append(row)
            total += row['images']

    first_page = next((i for i, p in enumerate(rows) if p['pageNumber'] == '1'), None)
    if not first_page:
        raise ValueError('PDF 未识别到正文起始页码，无法核对目录。')
    front, body = rows[:first_page], rows[first_page:]
    _check_front(root, front)
    headings = _headings(body, refs)
    checked = _toc_checked(front, headings)
    cache_ok = all(node.text == value for node, value in _updates(refs, captions, headings))
    paragraphs, missing = _paragraphs(root, first, body)
    _check_body(body, root, headings)
    issues = []
    for i, row in enumerate(rows, 1):
        expected = _roman(i) if i <= first_page else str(i-first_page)
        if row['pageNumber'] != expected:
            row['issues'].append('页脚页码错误')
        if i <= first_page:
            lines = [_norm(line) for line in row['lines']]
            if i > 2 and '签署页' in lines:
                row['issues'].append('封面跨页')
            if '目录' in lines and any('文件变更记录' in line for line in lines):
                row['issues'].append('目录与变更表同页')
        if row['issues']:
            issues.append(f"第 {i} 页 " + '、'.join(row['issues']))
    if total != len(sources):
        issues.append('文档与 PDF 的图片数量不符')
    for kind, key, label in [('Table', 'tables', '表'), ('Figure', 'figures', '图')]:
        if [n for row in body for n in row[key]] != list(range(1, len(captions[kind])+1)):
            issues.append(label + '题编号异常')
    if missing:
        issues.append(f'正文与表格文本缺少 {missing} 段')
    return dict(pages=len(rows), bodyStart=first_page+1, pageChecks=rows, headings=headings,
                headingCount=len(headings), tocChecked=checked, issues=issues,
                cacheMatches=cache_ok, tocMatches=checked == len(headings),
                tableCount=len(captions['Table']), figureCount=total, paragraphsCompared=paragraphs,
                pixelMatches=sum(row['pixelMatches'] for row in rows))
