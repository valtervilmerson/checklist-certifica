"""Rebuild the bundled stage-one catalog from the supplied SBIS 5.2 PDF."""
import json
import re
from collections import Counter
from pathlib import Path

import pymupdf

root = Path(__file__).resolve().parents[1]
doc = pymupdf.open(next(root.glob("*V5.2.pdf")))
items = []
ids = set()
pattern = r"(?:ECF|NGS[12])\.\d{2}\.\d{2}"
group = ""
for page in list(doc)[6:]:
    words = page.get_text("words")
    marks = [w for w in words if w[4] == "✓" and w[0] < 730]
    found = 0
    for table in page.find_tables().tables:
        for row in table.rows:
            cells = [c for c in row.cells if c]
            x, y, right, bottom = cells[0]
            def cell_text(cell):
                lines = {}
                for a,b,c,d,word,block,line,_ in words:
                    if cell[0] <= (a+c)/2 < cell[2] and cell[1] <= (b+d)/2 < cell[3]:
                        lines.setdefault((block,line), []).append(word)
                return "\n".join(" ".join(line) for line in lines.values())
            field = cell_text(cells[0])
            if re.match(r"(ECF|NGS[12])\.\d{2}\s*[-–]", field):
                group = " ".join(field.split())
            match = re.search(pattern, field)
            checks = [w for w in marks if y <= (w[1]+w[3])/2 < bottom]
            if not match:
                if len(cells)>=3 and not field and cells[1][0]<150 and cells[2][0]<250 and items and items[-1]["id"]==last_id:
                    extra=cell_text(cells[2])
                    if extra:
                        items[-1]["description"] += "\n"+extra
                continue
            last_id = match[0]
            assert last_id not in ids, last_id
            ids.add(last_id)
            if checks:
                found += len(checks)
                title = " ".join(cell_text(cells[1]).split())
                description = cell_text(cells[2])
                assert title and description and group.startswith(last_id.rsplit(".",1)[0]), (last_id, group)
                items.append(dict(id=last_id,title=title,description=description,group=group,page=page.number+1))
    assert found == len(marks), (page.number+1, found, len(marks))
(root/"catalog.json").write_text(json.dumps(items,ensure_ascii=False,indent=2),encoding="utf-8")
print(len(ids), Counter(i["id"].split(".")[0] for i in items))

