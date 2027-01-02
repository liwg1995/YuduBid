"""Offline Word/WPS page checks. Optional --suite DOCX_DIR PDF_DIR reads rendered files."""
from pathlib import Path
import hashlib
import json
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from docx import Document
from docx.oxml import OxmlElement
from docx.shared import Twips
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'electron' / 'services'))
from factory_pages import (DOCUMENT, W, _check_body, _check_front, _fields, _headings, _raster, _toc_checked,
                           _xml, inspect_pages, prepare_wps, write_cache)
from factory_finalize import identity, repair, rewrite


def field(p, command, value):
    node = OxmlElement('w:fldSimple')
    node.set(W + 'instr', command)
    run = OxmlElement('w:r')
    text = OxmlElement('w:t')
    text.text = value
    run.append(text)
    node.append(run)
    p._p.append(node)


def sample():
    doc = Document()
    doc.add_paragraph('目录')
    for i, title in enumerate(['1 范围', '2 文件目录'], 1):
        field(doc.add_paragraph(title), f'PAGEREF _TOC_{i:05d} \\h', '?')
    for i, label in enumerate(('范围', '文件目录'), 1):
        p = doc.add_paragraph(label)
        marker = OxmlElement('w:bookmarkStart')
        marker.set(W+'name', f'_TOC_{i:05d}')
        p._p.append(marker)
    field(doc.add_paragraph('表 '), 'SEQ Table', '99')
    field(doc.add_paragraph('图 '), 'SEQ Figure', '?')
    return doc


class PageTests(unittest.TestCase):
    def test_identity_guards_drawing_reference_section_margins_and_tabs(self):
        with TemporaryDirectory() as folder:
            doc = sample()
            run = doc.add_paragraph().add_run()
            run.add_tab()
            drawing = OxmlElement('w:drawing')
            ref = OxmlElement('a:blip')
            ref.set('ref', 'image1')
            drawing.append(ref)
            run._r.append(drawing)
            source = Path(folder) / '原件.docx'
            doc.save(source)
            for index in range(3):
                changed = Document(source)
                if index == 0:
                    changed._element.xpath('.//w:drawing')[0][0].set('ref', 'image2')
                elif index == 1:
                    changed.sections[0].left_margin = Twips(999)
                else:
                    tab = changed._element.xpath('.//w:tab')[0]
                    tab.getparent().remove(tab)
                dest = Path(folder) / f'修改{index}.docx'
                rewrite(source, dest, changed)
                self.assertNotEqual(identity(source), identity(dest))

    def test_repair_short_table_and_last_row_only_once(self):
        for count in [3, 23]:
            doc = Document()
            cap = doc.add_paragraph('表 ')
            field(cap, 'SEQ Table 1', '1')
            table = doc.add_table(rows=count, cols=1)
            for i, row in enumerate(table.rows):
                row.cells[0].text = '表头' if not i else f'记录-{i}'
            previous = dict(physicalPage=6, tables=[1] if count==3 else [], lines=[f'记录-{count-2}'])
            current = dict(tables=[], images=0, verticalFill=10, lines=['表头', f'记录-{count-1}'])
            report = {'pageChecks': [previous, current]}
            self.assertEqual(len(repair(doc, report)), 1)
            self.assertFalse(repair(doc, report))
            if count == 3:
                self.assertTrue(cap.paragraph_format.page_break_before)
            else:
                self.assertTrue(table.rows[-2].cells[0].paragraphs[0].paragraph_format.keep_with_next)
                self.assertFalse(cap.paragraph_format.page_break_before)

    def test_incomplete_review_bundle_is_rejected(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            sample().save(root / '一份.docx')
            (root / '复核记录.json').write_text('{"files":[]}', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '清单'):
                verify_suite(root, root / 'PDF')

    def test_write_only_bound_fields(self):
        with TemporaryDirectory() as folder:
            source = Path(folder) / '测试 原件.docx'
            dest = Path(folder) / '另存.docx'
            sample().save(source)
            refs, _, _ = _fields(sample()._element)
            result = {'headings': _headings([
                {'physicalPage': 5, 'lines': ['1 范围', '12 文件目录']},
                {'physicalPage': 6, 'lines': ['前页表尾 - 2 文件目录']}
            ], refs)}
            self.assertEqual([p['page'] for p in result['headings']], [1, 2])
            write_cache(source, dest, result)
            with ZipFile(source) as a, ZipFile(dest) as b:
                for entry in a.namelist():
                    if entry != DOCUMENT:
                        self.assertEqual(a.read(entry), b.read(entry))
                raw = _xml(a, DOCUMENT)
                edited = _xml(b, DOCUMENT)
                self.assertEqual([_fields(raw)[0][i][2].text for i in range(2)], ['?', '?'])
                refs, seq, _ = _fields(edited)
                self.assertEqual([value.text for _, _, value in refs], ['1', '2'])
                self.assertEqual([seq[k][0].text for k in ('Table', 'Figure')], ['1', '1'])
                self.assertEqual([f.attrib for f in raw.iter(W+'fldSimple')],
                                 [f.attrib for f in edited.iter(W+'fldSimple')])
            with self.assertRaises(FileExistsError):
                write_cache(source, source, result)
            result['headings'].reverse()
            with self.assertRaises(ValueError):
                write_cache(source, Path(folder) / '错误.docx', result)

    def test_toc_does_not_accept_page_prefix_or_placeholder(self):
        headings = [{'title': '1 范围', 'page': 1}, {'title': '2 文件目录', 'page': 2}]
        for first, second, expected in [('1', '2', 2), ('1', '22', 1), ('?', '2', 1), ('?', '?', 0)]:
            rows = [{'lines': ['项目文件目录', '目 录', '1 范围…' + first, '2 文', '件目录' + second]}]
            self.assertEqual(_toc_checked(rows, headings), expected)

    def test_missing_heading_and_unbound_cache_fail_closed(self):
        doc = sample()
        refs, _, _ = _fields(doc._element)
        with self.assertRaises(ValueError):
            _headings([{'physicalPage': 4, 'lines': ['1 范围', '有关 2 文件目录的信息']}], refs)
        doc._element.xpath('.//w:bookmarkStart')[0].set(W+'name', '_TOC_8888')
        with self.assertRaises(ValueError):
            _fields(doc._element)

    def test_wps_fixes_only_cover_and_empty_toc_paragraphs(self):
        doc = Document()
        doc.add_table(rows=1, cols=1).cell(0, 0).text = '编号：检查'
        title = doc.add_paragraph('产品')
        title.paragraph_format.space_before = Twips(3400)
        doc.add_paragraph('测试计划')
        org = doc.add_paragraph('编制单位')
        org.paragraph_format.space_before = Twips(4700)
        doc.add_paragraph('2027 年 1 月')
        doc.add_paragraph('签署页')
        toc = OxmlElement('w:instrText')
        toc.text = ' TOC \\h '
        doc.add_paragraph().add_run()._r.append(toc)
        end = OxmlElement('w:fldChar')
        end.set(W+'fldCharType', 'end')
        doc.add_paragraph().add_run()._r.append(end)
        gap = doc.add_paragraph()
        gap.add_run().bold = True
        doc.add_section()
        original = [p.text for p in doc.paragraphs]
        self.assertEqual(len(prepare_wps(doc)), 2)
        self.assertEqual(prepare_wps(doc), [])
        self.assertEqual(len(doc.sections), 2)
        self.assertEqual([p.text for p in doc.paragraphs], original)
        self.assertTrue(gap.runs[0].bold)
        self.assertLess(title.paragraph_format.space_before.twips, 3400)
        self.assertLess(org.paragraph_format.space_before.twips, 4700)
        self.assertEqual(gap.paragraph_format.line_spacing.twips, 20)
        self.assertEqual(prepare_wps(sample()), [])

    def test_cover_signatures_and_revision_are_checked_per_page(self):
        doc = Document()
        doc.add_table(rows=1, cols=1).cell(0, 0).text = '编号：A-SRS'
        for title in ['项目', '需求规格说明', '编制单位', '2027年1月', '签署页', '', '']:
            doc.add_paragraph(title)
        doc.add_table(rows=1, cols=1).cell(0, 0).text = '编写：日期：'
        doc.add_paragraph()
        doc.add_paragraph('文件变更记录表')
        doc.add_table(rows=1, cols=2).cell(0, 0).text = '版本号'
        front = [dict(lines=[line], issues=[]) for line in (
            '编号：A-SRS 项目 需求规格说明 编制单位 2027 年 1 月',
            '签署页 编写： 日期：', '文件变更记录表 版本号', '目录')]
        _check_front(doc._element, front)
        self.assertFalse(any(row['issues'] for row in front))
        front[0]['lines'] = ['编号：A-ITP 项目 集成测试计划 编制单位 2027 年 1 月']
        front[1], front[2] = front[2], front[1]
        _check_front(doc._element, front)
        self.assertEqual([row['issues'] for row in front],
                         [['封面与文档不符'], ['签署页与文档不符'], ['文件变更记录与文档不符'], []])
        with self.assertRaises(ValueError):
            _check_front(doc._element, front[:3])

    def test_wps_footer_does_not_fill_an_almost_empty_page(self):
        class Page:
            def get_size(self):
                return 595, 842

            def render(self, scale, grayscale):
                return self

            def to_pil(self):
                image = Image.new('L', self.get_size(), 255)
                draw = ImageDraw.Draw(image)
                draw.rectangle((70, 70, 520, 209), fill=0)
                draw.rectangle((310, 762, 314, 770), fill=0)
                return image

            def close(self):
                pass

        issues = []
        self.assertEqual(_raster(Page(), issues), 19)
        self.assertFalse(issues)

    def test_orphans_are_blockers(self):
        doc = sample()
        table = doc.add_table(rows=2, cols=2)
        table.cell(0, 0).text, table.cell(0, 1).text = '项目', '结论'
        table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
        page = dict(lines=['表 1 示例', '项目 结论'], images=1, tables=[], figures=[], issues=[],
                    notes=[], verticalFill=79)
        _check_body([page], doc._element, [])
        self.assertIn('页末孤立表头', page['issues'])
        self.assertIn('图与图题未配对', page['issues'])


def verify_suite(docx_dir, pdf_dir):
    documents = sorted(p for p in docx_dir.glob('*.docx') if not p.name.startswith('~$'))
    if not documents:
        raise ValueError('没有可核验的文档。')
    manifest = docx_dir / '复核记录.json'
    records = {}
    if manifest.exists():
        report = json.loads(manifest.read_text(encoding='utf-8'))
        records = {item['name']: item for item in report['files']}
        if len(records) != 12 or len(report['files']) != 12 or set(records) != {p.name for p in documents}:
            raise ValueError('实际文件与整套终稿清单不一致。')
    pages = 0
    for source in documents:
        rendered = pdf_dir / (source.stem + '.pdf')
        if records:
            for file, key in [(source, 'hash'), (rendered, 'pdfHash')]:
                if hashlib.sha256(file.read_bytes()).hexdigest() != records[source.name][key]:
                    raise ValueError(f'{file.name} 与复核时的版本不一致。')
        result = inspect_pages(source, rendered)
        if not result['tocMatches'] or not result['cacheMatches'] or result['issues']:
            raise ValueError(f"{source.name} 目录或版式核对失败 {result['issues'][:3]}")
        if records and result['pages'] != records[source.name]['pages']:
            raise ValueError(f'{source.name} 页数与记录不一致。')
        pages += result['pages']
    if records and report['pages'] != pages:
        raise ValueError('终稿总页数与记录不一致。')
    print(f'本地复核通过，{len(documents)} 份文档，共 {pages} 页。')


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--suite':
        verify_suite(Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        unittest.main()
