"""Content shared by the private 3.23.0 renderer and its row checks."""


def step_observation(run, number):
    if not run or run.get('status') in ('NOT_RUN', 'BLOCKED'):
        return '未执行' if not run or run.get('status') == 'NOT_RUN' else '受阻'
    for step in run.get('step_results', []):
        if step.get('step_number') == number and step.get('actual'):
            return f"{step['status']} · {step['actual']}"
    return '仅有用例级记录，未提供本步骤实测记录'


def excluded_rows(baseline, group):
    from system_test_content import STN_CATEGORIES, tailoring_text
    key = list(STN_CATEGORIES)[group - 1]
    record = baseline.get('system_test_tailoring', {}).get(key)
    if record:
        return [('不适用', '—', '—', tailoring_text(record))]
    return [('待补充', '待补充', '待确认', '不适用时必须说明原因')]


def execution_log(doc, cases, runs, evidence, baseline):
    from generate_docs import para, table
    registry = {e['id']: e for e in evidence.get('evidence_manifest', baseline.get('evidence_manifest', []))}
    rows = []
    for case in cases:
        run = runs.get(case['id'])
        if not run:
            continue
        sources = dict.fromkeys(registry[key]['path'] for key in run.get('evidence_ids', []) if key in registry)
        rows.append((case['id'], run.get('date') or '—', run.get('executor') or '—',
                     '、'.join(sources) or '未提供原始记录'))
    if rows:
        log = table(doc, ['用例编号', '执行日期', '执行者', '原始记录文件'], rows, '执行记录来源')
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        for row in log.rows[1:]:
            for paragraph in row.cells[-1].paragraphs:
                paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
    else:
        para(doc, '尚无执行记录。测试完成后需核对实际结果与原始证据。')
