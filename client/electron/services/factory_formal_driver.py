"""Local adapter for the verified 3.23.0 document generator."""
from pathlib import Path
from hashlib import sha256
import json
import sys

import generate_docs
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Cm
from word_layout import add_inline_picture

append_original = generate_docs.append_screenshot


def with_original_captures(doc, case, stage, mode, number, output_dir, manifest, caption_writer=None, run=None):
    """Preserve actual browser captures beside the generated execution summary."""
    caption = caption_writer
    if mode == 'auto' and caption_writer:
        label = '测试用例与预期结果'
        if run and run.get('status') in ('PASS', 'FAIL'):
            label = '实测日志摘录' if run.get('console_output') else '执行记录摘要'
        caption = lambda _: caption_writer(f"{case['id']} {label}")
    append_original(doc, case, stage, mode, number, output_dir, manifest, caption, run)
    if stage != 'system' or mode != 'auto' or not run:
        return
    for ref in run.get('evidence_ids', []):
        item = registry.get(ref)
        if not item or item.get('case_id') != case['id'] or item.get('kind') != 'screenshot':
            continue
        file = (origin / item['path']).resolve(strict=True)
        if not file.is_relative_to(origin / 'evidence') or file.suffix.lower() not in ('.png', '.jpg', '.jpeg'):
            raise ValueError('截图文件位置或格式不正确。')
        if sha256(file.read_bytes()).hexdigest() != item['sha256'].lower():
            raise ValueError('原始截图与执行记录不符。')
        paragraph = doc.add_paragraph(style='Normal')
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.paragraph_format.first_line_indent = Cm(0)
        paragraph.paragraph_format.keep_with_next = True
        add_inline_picture(paragraph, file, doc.sections[-1], max_width_cm=14.1, max_height_cm=13.8)
        generate_docs._seq_caption(doc, 'Figure', f"{case['id']}  ·  {item['description']}")
        manifest[-1].setdefault('original_evidence_ids', []).append(ref)


if __name__ == '__main__':
    baseline_file = Path(sys.argv[1]).resolve(strict=True)
    origin = baseline_file.parent
    baseline = json.loads(baseline_file.read_text(encoding='utf-8'))
    evidence_file = origin / 'evidence.json'
    evidence = json.loads(evidence_file.read_text(encoding='utf-8')) if evidence_file.is_file() else {}
    registry = {item['id']: item for item in evidence.get('evidence_manifest', baseline.get('evidence_manifest', []))}
    generate_docs.append_screenshot = with_original_captures
    sys.exit(generate_docs.main())
