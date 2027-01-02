"""Apply print layout to generated content before the factory seals each DOCX."""
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, Twips
from docx.text.paragraph import Paragraph


# Match the entire header. Unrecognised tables keep their template's column widths.
COLUMN_SHARES = {
    '序号|接口名称|接口标识|发送者|接收者|交换内容': (8, 14, 14, 17, 17, 30),
    '序号|软件项名称|软件版本|数量|备注': (8, 19, 19, 11, 43),
    '序号|设备/配置项|参考配置描述|数量要求': (8, 23, 54, 15),
    '序号|测试项标识|测试项名称|参与模块|预期判定要点|测试结论|说明': (7, 12, 13, 18, 18, 12, 20),
    '一级：软件名称|二级：模块标识/名称|三级：子模块标识/名称|子模块职责': (14, 22, 24, 40),
    '序号|子功能名称/标识|功能描述|优先级|开发状态': (8, 27, 35, 16, 14),
    '序号|角色|用例（事件）名称/标识|用例目标': (8, 17, 31, 44),
    '接口标识|名称|类型/协议|输入输出|异常约束': (13, 14, 19, 32, 22),
    '实体标识|数据实体|说明|关键字段': (14, 18, 34, 34),
    '需求ID|合格性检验方法|通过准则|适用条件': (15, 20, 43, 22),
    '测试项名称|测试项标识|追踪关系|测试范围': (20, 18, 19, 43),
    '用例ID|名称|来源 SDD 设计项|接口/链路': (14, 17, 35, 34),
    '用例ID|测试项目|关联 SRS 需求|验收准则': (14, 20, 25, 41),
    '用例标识|用例名称|覆盖条件|预期与判定': (15, 24, 27, 34),
    '单元名称|类/方法标识|测试用例|测试结论': (17, 36, 31, 16),
    '测试用例标识|模块/方法|实际结果|判定': (20, 25, 41, 14),
    '步骤|操作/输入|预期观察点|实际结果（执行记录填写）': (9, 28, 28, 35),
    '模块ID|模块职责|三级子模块|依赖/交互': (15, 36, 25, 24),
    '字段|类型|允许空|键/索引|含义': (22, 17, 13, 15, 33),
    '用例编号|执行日期|执行者|原始记录文件': (15, 19, 20, 46),
}


def _values(row):
    return [''.join(t.text or '' for t in cell.iter(qn('w:t'))) for cell in row.tc_lst]


def _fit_columns(table, rows, code):
    labels = _values(rows[0])
    shares = COLUMN_SHARES.get('|'.join(labels))
    if not shares:
        return
    grid = table.tblGrid.gridCol_lst
    if len(grid) != len(shares) or len(labels) != len(grid):
        return
    if any(sum(cell.grid_span for cell in row.tc_lst) != len(grid) for row in rows):
        return
    if code == 'STP' and labels[:2] == ['用例ID', '测试项目'] and len(rows) == 2:
        values = _values(rows[1])
        if len(values) == 4 and values[0] == '-' and values[1].startswith('本类别无适用项'):
            shares = (14, 50, 21, 15)
    fixed = table.tblPr.xpath('./w:tblW[@w:type="dxa"]/@w:w')
    total = int(fixed[0]) if fixed else sum(col.w.twips for col in grid)
    if total <= 0:
        return
    widths = [round(total * share / 100) for share in shares]
    widths[-1] += total - sum(widths)
    for col, width in zip(grid, widths):
        col.w = Twips(width)
    for row in rows:
        start = 0
        for cell in row.tc_lst:
            end = start + cell.grid_span
            cell.width = Twips(sum(widths[start:end]))
            if labels[0] == '序号' and row is not rows[0]:
                center = labels[start] in ('序号', '优先级', '开发状态')
                for paragraph in cell.p_lst:
                    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER if center else WD_ALIGN_PARAGRAPH.LEFT
            start = end


def _compact_marker(paragraph):
    # Word reserves a full line for an otherwise empty field / section break.
    fmt = paragraph.paragraph_format
    fmt.space_before = fmt.space_after = Pt(0)
    fmt.line_spacing = Pt(1)
    props = paragraph._p.pPr
    snap = OxmlElement('w:snapToGrid')
    snap.set(qn('w:val'), '0')
    props.insert_element_before(snap, 'w:spacing')
    mark = OxmlElement('w:rPr')
    mark.get_or_add_sz().val = Pt(1)
    props.insert_element_before(mark, 'w:sectPr')


def _trim_toc(doc):
    # Only discard formatting-only spacers between the end of the TOC and its
    # section break. A run, bookmark, drawing or other intervening node stops us.
    ends = doc._element.body.xpath(
        './w:p[w:r/w:instrText[starts-with(normalize-space(.), "TOC ")]]'
        '/following-sibling::w:p[w:r/w:fldChar[@w:fldCharType="end"]][1]')
    if len(ends) != 1 or len(ends[0]) != 1 or len(ends[0][0]) != 1:
        return
    end = ends[0]
    spacers = []
    node = end.getnext()
    while node is not None and node.tag == qn('w:p') and len(node) == 1 and node.pPr is not None:
        if node.pPr.sectPr is not None:
            if spacers and len(node.pPr) == 1:
                for spacer in spacers:
                    spacer.getparent().remove(spacer)
                _compact_marker(Paragraph(end, doc))
                _compact_marker(Paragraph(node, doc))
            return
        spacers.append(node)
        node = node.getnext()


def prepare_layout(doc, code):
    if code == 'ITP':
        _trim_toc(doc)
    elif code == 'ITD':
        for paragraph in doc.paragraphs:
            if ''.join(paragraph.text.split()) == '目录':
                paragraph.paragraph_format.page_break_before = True
                break
    for table in doc._element.body.tbl_lst:
        caption = table.getprevious()
        if caption is None or not caption.xpath('./w:fldSimple[starts-with(@w:instr,"SEQ Table ")]'):
            continue
        rows = table.tr_lst
        if not rows or not rows[0].xpath('./w:trPr/w:tblHeader'):
            continue
        if len(rows) > 1:
            for paragraph in rows[0].xpath('./w:tc/w:p'):
                paragraph.get_or_add_pPr().get_or_add_keepNext().val = True
        if code == 'SRS':
            for side in table.xpath('./w:tblPr/w:tblCellMar/* | ./w:tr/w:tc/w:tcPr/w:tcMar/*'):
                if side.tag in (qn('w:left'), qn('w:right')) and side.get(qn('w:type')) == 'dxa':
                    if int(side.get(qn('w:w'), '0')) < 85:
                        side.set(qn('w:w'), '85')
        _fit_columns(table, rows, code)
