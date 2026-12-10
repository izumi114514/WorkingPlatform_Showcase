"""Export the workbench's report Markdown to Word with the Python standard library."""

import re
from xml.sax.saxutils import escape, quoteattr
from zipfile import ZIP_DEFLATED, ZipFile


WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
INLINE = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)|\*\*([^*\n]+)\*\*")
TABLE_SEPARATOR = re.compile(r"\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?")


def _text(value):
    return escape(re.sub(r"[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]", "", value))


def _run(text, properties=""):
    props = f"<w:rPr>{properties}</w:rPr>" if properties else ""
    return f'<w:r>{props}<w:t xml:space="preserve">{_text(text)}</w:t></w:r>'


def _paragraph(text, links, style="", list_id=0):
    properties = f'<w:pStyle w:val="{style}"/>' if style else ""
    if list_id:
        properties += f'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="{list_id}"/></w:numPr>'
    runs, offset = [], 0
    for token in INLINE.finditer(text):
        runs.append(_run(text[offset:token.start()]))
        if token[3]:
            runs.append(_run(token[3], "<w:b/>"))
        else:
            ref = links.setdefault(token[2], f"link{len(links) + 1}")
            label = _run(token[1], '<w:color w:val="245788"/><w:u w:val="single"/>')
            runs.append(f'<w:hyperlink r:id="{ref}">{label}</w:hyperlink>')
        offset = token.end()
    runs.append(_run(text[offset:]))
    return f'<w:p><w:pPr>{properties}</w:pPr>{"".join(runs)}</w:p>'


def _cells(line):
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _table(rows, links):
    width = 9360 // len(rows[0])
    grid = f'<w:gridCol w:w="{width}"/>' * len(rows[0])
    borders = "".join(
        f'<w:{side} w:val="single" w:sz="4" w:color="D9D9D9"/>'
        for side in ("top", "left", "bottom", "right", "insideH", "insideV")
    )
    out = [f'<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>{borders}</w:tblBorders>'
           f'<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>{grid}</w:tblGrid>']
    for index, row in enumerate(rows):
        out.append("<w:tr><w:trPr><w:tblHeader/></w:trPr>" if index == 0 else "<w:tr>")
        for cell in row:
            shade = '<w:shd w:fill="EAF0F6"/>' if index == 0 else ""
            para = _paragraph(cell, links, "TableHeader" if index == 0 else "TableText")
            out.append(f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{shade}</w:tcPr>{para}</w:tc>')
        out.append("</w:tr>")
    return "".join(out) + "</w:tbl>"


def _body(markdown, title, links):
    lines = [line.strip() for line in markdown.splitlines()]
    if not next((line for line in lines if line), "").startswith("# "):
        lines.insert(0, "# " + title)
    blocks = []
    pos = 0
    while pos < len(lines):
        line = lines[pos]
        pos += 1
        if not line or line == "---":
            continue
        heading = re.fullmatch(r"(#{1,6})\s+(.+)", line)
        item = re.fullmatch(r"([-+*]|\d+[.)])\s+(.+)", line)
        if pos < len(lines) and "|" in line and TABLE_SEPARATOR.fullmatch(lines[pos]):
            rows = [_cells(line)]
            pos += 1
            while pos < len(lines) and "|" in lines[pos] and len(_cells(lines[pos])) == len(rows[0]):
                rows.append(_cells(lines[pos]))
                pos += 1
            blocks.append(_table(rows, links))
        elif heading:
            style = "Title" if not blocks and heading[1] == "#" else "Heading1" if len(heading[1]) <= 2 else "Heading2"
            blocks.append(_paragraph(heading[2], links, style))
        elif item:
            blocks.append(_paragraph(item[2], links, list_id=1 if len(item[1]) == 1 else 2))
        else:
            blocks.append(_paragraph(line, links))
    return "".join(blocks)


FONT_ALIASES = {
    "微软雅黑": "Microsoft YaHei",
    "microsoft yahei": "Microsoft YaHei",
    "yahei": "Microsoft YaHei",
    "宋体": "SimSun",
    "simsun": "SimSun",
    "黑体": "SimHei",
    "simhei": "SimHei",
    "仿宋": "FangSong",
    "仿宋_gb2312": "FangSong",
    "fangsong": "FangSong",
    "楷体": "KaiTi",
    "楷体_gb2312": "KaiTi",
    "kaiti": "KaiTi",
    "等线": "DengXian",
    "dengxian": "DengXian",
    "苹方": "PingFang SC",
    "思源黑体": "Source Han Sans SC",
    "思源宋体": "Source Han Serif SC",
}


def _normalize_font(value, default):
    raw = str(value or "").strip()
    if not raw:
        return default
    mapped = FONT_ALIASES.get(raw.lower(), raw)
    cleaned = re.sub(r"[\x00-\x1f\x7f<>\"'&]", "", mapped).strip()
    return cleaned or default


def write_report_docx(path, title, markdown, font_cn="Microsoft YaHei", font_ascii="Times New Roman"):
    links = {}
    body = _body(markdown, title, links)
    east_asia_font = _normalize_font(font_cn, "Microsoft YaHei")
    latin_font = _normalize_font(font_ascii, "Times New Roman")
    main = (
        f'<w:document xmlns:w="{WORD_NS}" xmlns:r="{REL_NS}"><w:body>{body}<w:sectPr>'
        '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" '
        'w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
    )
    styles = [
        f'<w:styles xmlns:w="{WORD_NS}"><w:docDefaults><w:rPrDefault><w:rPr>'
        f'<w:rFonts w:ascii={quoteattr(latin_font)} w:hAnsi={quoteattr(latin_font)} '
        f'w:eastAsia={quoteattr(east_asia_font)}/>'
        '<w:sz w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>'
        '<w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    ]
    for style_id, name, points, level in (
        ("Title", "Title", 18, None), ("Heading1", "heading 1", 15, 0),
        ("Heading2", "heading 2", 13, 1), ("TableHeader", "Table Header", 11, None),
        ("TableText", "Table Text", 11, None),
    ):
        paragraph = '<w:keepNext/><w:spacing w:before="160" w:after="120"/>' if style_id.startswith(("Title", "Heading")) else ""
        if level is not None:
            paragraph += f'<w:outlineLvl w:val="{level}"/>'
        bold = "" if style_id == "TableText" else "<w:b/>"
        styles.append(f'<w:style w:type="paragraph" w:styleId="{style_id}"><w:name w:val="{name}"/>'
                      f'<w:pPr>{paragraph}</w:pPr><w:rPr>{bold}<w:sz w:val="{points * 2}"/></w:rPr></w:style>')
    numbering = [f'<w:numbering xmlns:w="{WORD_NS}">']
    for list_id, fmt, label in ((1, "bullet", "•"), (2, "decimal", "%1.")):
        numbering.append(f'<w:abstractNum w:abstractNumId="{list_id}"><w:lvl w:ilvl="0"><w:start w:val="1"/>'
                         f'<w:numFmt w:val="{fmt}"/><w:lvlText w:val="{label}"/><w:pPr>'
                         '<w:ind w:left="480" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum>')
    numbering.extend(f'<w:num w:numId="{i}"><w:abstractNumId w:val="{i}"/></w:num>' for i in (1, 2))
    parts = {"document": (main, "document.main"), "styles": ("".join(styles) + "</w:styles>", "styles"),
             "numbering": ("".join(numbering) + "</w:numbering>", "numbering")}
    overrides = "".join(f'<Override PartName="/word/{part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>'
                        for part, (_, kind) in parts.items())
    rels = [f'<Relationship Id="{part}" Type="{REL_NS}/{part}" Target="{part}.xml"/>' for part in ("styles", "numbering")]
    rels.extend(f'<Relationship Id="{ref}" Type="{REL_NS}/hyperlink" Target={quoteattr(url)} TargetMode="External"/>'
                for url, ref in links.items())
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as doc:
        doc.writestr("[Content_Types].xml", f'<Types xmlns="{CONTENT_TYPES_NS}"><Default Extension="rels" '
                     'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                     f'<Default Extension="xml" ContentType="application/xml"/>{overrides}</Types>')
        doc.writestr("_rels/.rels", f'<Relationships xmlns="{PACKAGE_REL_NS}"><Relationship Id="document" '
                     f'Type="{REL_NS}/officeDocument" Target="word/document.xml"/></Relationships>')
        doc.writestr("word/_rels/document.xml.rels", f'<Relationships xmlns="{PACKAGE_REL_NS}">{"".join(rels)}</Relationships>')
        for part, (xml, _) in parts.items():
            doc.writestr(f"word/{part}.xml", xml)
