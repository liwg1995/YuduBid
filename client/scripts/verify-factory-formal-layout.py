"""Run with the factory document Python environment, no Office installation needed."""
from pathlib import Path
import sys
import unittest

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Twips

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'electron' / 'services'))
from factory_formal_layout import COLUMN_SHARES, prepare_layout


def add_table(doc, labels, caption=True):
    if caption:
        field = OxmlElement('w:fldSimple')
        field.set(qn('w:instr'), 'SEQ Table \\* ARABIC')
        doc.add_paragraph()._p.append(field)
    table = doc.add_table(rows=2, cols=len(labels))
    table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
    for col, cell, label in zip(table.columns, table.rows[0].cells, labels):
        col.width = Twips(2000)
        cell.text = label
    return table


class LayoutTests(unittest.TestCase):
    def test_body_only_and_merged_width(self):
        for key, shares in COLUMN_SHARES.items():
            self.assertEqual((len(shares), sum(shares)), (len(key.split('|')), 100))
        doc = Document()
        labels = ['序号', '角色', '用例（事件）名称/标识', '用例目标']
        cover = add_table(doc, labels, False)
        original = cover._tbl.xml
        body = add_table(doc, labels)
        body.cell(1, 2).merge(body.cell(1, 3))
        side = OxmlElement('w:left')
        side.set(qn('w:type'), 'dxa')
        side.set(qn('w:w'), '0')
        margin = OxmlElement('w:tblCellMar')
        margin.append(side)
        body._tbl.tblPr.append(margin)
        prepare_layout(doc, 'SRS')
        self.assertEqual(cover._tbl.xml, original)
        self.assertEqual(side.get(qn('w:w')), '85')
        self.assertTrue(all(cell.paragraphs[0].paragraph_format.keep_with_next for cell in body.rows[0].cells))
        self.assertEqual([col.width.twips for col in body.columns], [640, 1360, 2480, 3520])
        self.assertEqual(body.cell(1, 2).width.twips, 6000)

    def test_only_excluded_test_group_gets_wide_reason(self):
        doc = Document()
        labels = ['用例ID', '测试项目', '关联 SRS 需求', '验收准则']
        excluded = add_table(doc, labels)
        excluded.cell(1, 0).text = '-'
        excluded.cell(1, 1).text = '本类别无适用项。理由见说明。'
        actual = add_table(doc, labels)
        actual.cell(1, 0).text = 'TC-01'
        prepare_layout(doc, 'STP')
        self.assertEqual(excluded.cell(1, 1).width.twips, 4000)
        self.assertEqual(actual.cell(1, 1).width.twips, 1600)

    def test_toc_preserves_fields_sections_and_bookmarks(self):
        doc = Document()
        instruction = OxmlElement('w:instrText')
        instruction.text = ' TOC \\h '
        doc.add_paragraph().add_run()._r.append(instruction)
        end = OxmlElement('w:fldChar')
        end.set(qn('w:fldCharType'), 'end')
        marker = doc.add_paragraph()
        marker.add_run()._r.append(end)
        spacer = doc.add_paragraph()
        spacer.paragraph_format.keep_with_next = True
        bookmark = OxmlElement('w:bookmarkStart')
        spacer._p.append(bookmark)
        doc.add_section()
        original = doc._element.xml
        prepare_layout(doc, 'ITP')
        self.assertEqual(doc._element.xml, original)
        spacer._p.remove(bookmark)
        prepare_layout(doc, 'ITP')
        self.assertEqual(len(doc.paragraphs), 3)
        self.assertEqual(len(doc.sections), 2)
        self.assertEqual(marker.paragraph_format.line_spacing.twips, 20)
        self.assertIsNotNone(end.getparent())
        self.assertEqual(instruction.text, ' TOC \\h ')


if __name__ == '__main__':
    unittest.main()
