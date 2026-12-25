"""Run from the repo root. Keep manual English edits on the matching source line."""
import html
import re
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

ZH = Path("README.md")
EN = Path("README.en.md")
HAN = re.compile(r"[\u3400-\u9fff]")
# Keep syntax and destinations out of the translator, including Chinese paths.
PROTECTED = re.compile(
    r'<!--.*?-->|<code\b[^>]*>.*?</code>|<[^>]+>|`+[^`]*`+|\]\([^)]+\)'
    r'|https?://[^\s<>]+|^\s*(?:#{1,6} |[-*+] |\d+[.] |> )|[|*\[\]]|!\[|&\w+;'
)
ATTR = re.compile(r' (alt|title)="([^"]*)"')


@lru_cache
def model():
    import ctranslate2
    import sentencepiece
    root = Path(sys.argv[1])
    return (sentencepiece.SentencePieceProcessor(model_file=str(root / "sentencepiece.model")),
            ctranslate2.Translator(str(root / "model"), device="cpu"))


@lru_cache
def translate(text):
    if not HAN.search(text):
        return text.translate(str.maketrans("。，：！？；", ".,:!?;"))
    tokenizer, translator = model()
    result = []
    for sentence in re.split(r"(?<=[。！？])", text.strip()):
        if not sentence:
            continue
        tokens = tokenizer.encode(sentence, out_type=str)
        if len(tokens) > 450:
            raise ValueError("Split long README sentences before translating")
        output = translator.translate_batch([tokens], max_decoding_length=512)[0]
        value = tokenizer.decode(output.hypotheses[0]).replace("▁", " ").strip()
        if not value or HAN.search(value):
            raise ValueError(f"Check translation of {sentence!r}")
        result.append(html.escape(value, quote=False))
    return text[:len(text)-len(text.lstrip())] + " ".join(result) + text[len(text.rstrip()):]


def translate_line(line):
    parts = []
    start = 0
    for match in PROTECTED.finditer(line):
        parts.append(translate(line[start:match.start()]))
        token = match[0]
        if token.startswith("<img "):
            token = ATTR.sub(lambda a: f' {a[1]}="{translate(a[2]).replace(chr(34), "&quot;")}"', token)
        parts.append(token)
        start = match.end()
    parts.append(translate(line[start:]))
    return "".join(parts)


def slug(title):
    return re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")


def render(source, previous, english):
    # Reuse entire reviewed lines, even when a section moves or a paragraph is deleted.
    memory = dict(zip(previous.splitlines(), english.splitlines(), strict=True))
    lines = []
    anchors = {}
    links = []
    fence = None
    for line in source.splitlines():
        marker = re.match(r"^\s*(`{3,}|~{3,})", line)
        if fence or marker:
            if not fence:
                fence = marker[1]
            elif line.strip().startswith(fence) and not line.strip().strip(fence[0]):
                fence = None
            lines.append(line)
            continue
        target = memory[line] if line in memory else translate_line(line)
        # Keep the localized artwork even when the Chinese alt text changes.
        target = target.replace("](./docs/images/yudubid-banner.png)",
                                "](./docs/images/yudubid-banner-en.png)")
        if re.match(r"^#{1,6} ", line):
            anchors[slug(line.split(" ", 1)[1])] = slug(target.split(" ", 1)[1])
        if line not in memory and ('href="#' in line or '](#' in line):
            links.append(len(lines))
        lines.append(target)
    if fence:
        raise ValueError("Unclosed code fence")
    for i in links:
        lines[i] = re.sub(r'(href="#|\]\(#)([^")]+)', lambda m: m[1] + anchors.get(m[2], m[2]), lines[i])
    return "\n".join(lines) + "\n"


def git(*args):
    return subprocess.check_output(["git", *args], text=True, encoding="utf-8")


if __name__ == "__main__":
    base = git("log", "-1", "--format=%H", "--", EN).strip()
    previous = git("show", f"{base}:{ZH}")
    english = EN.read_text(encoding="utf-8")
    source = ZH.read_text(encoding="utf-8")
    if "--test" in sys.argv:
        extra = '## 新功能\n\n[下载文件](./测试.zip)\n\n```bash\necho 中文\n```\n'
        test = render(source+extra, previous, english)
        assert test.endswith('(./测试.zip)\n\n```bash\necho 中文\n```\n')
        assert '新功能' not in test and '下载文件' not in test and '▁' not in test
        assert render(previous, previous, english) == english
        moved = render('## 新功能\n[下载文件](#新功能)\n', previous, english)
        assert moved.endswith('](#' + slug(moved.splitlines()[0][3:]) + ')\n')
        banner = "[![新功能](./docs/images/yudubid-banner.png)](./docs/images/modern-ui-home.png)"
        assert render(banner, previous, english).endswith(
            "](./docs/images/yudubid-banner-en.png)](./docs/images/modern-ui-home.png)\n")
        print("Translation, banner and code preservation tests passed")
    output = render(source, previous, english)
    if output != english:
        EN.write_text(output, encoding="utf-8")
