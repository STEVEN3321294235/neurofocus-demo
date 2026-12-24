"""Turn the Markdown files in docs/ into PDFs, one topic to a page, and check them.

    python3 scripts/make_pdf.py OUTPUT_FOLDER

Every "## " heading starts a new page. The text is set as large as fits: one
size for the whole proposal, topic by topic in the other two. The script stops
with an error if:
    a link or picture is missing, or a weekday does not match its date
    a topic does not fit on its page, or anything sticks out at the side
    the finished PDF has more or fewer pages than topics

Needs: pip install markdown; Node with Playwright and Chromium.
"""
import json
import os
import re
import subprocess
import sys
from datetime import date

import markdown

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
WEB = "https://github.com/STEVEN3321294235/neurofocus-demo/blob/claude/admiring-noether-tuujbg/"
# file, name of the PDF, largest and smallest text size in points, one size for all topics?
FILES = [("1_PROPOSAL.md", "1 Proposal.pdf", 23, 18, True), ("2_APP.md", "2 App 點整.pdf", 16, 12, False),
         ("3_RESULTS.md", "3 點樣證明，點樣交.pdf", 16, 11.5, False)]
CSS = """
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#1f2328;font-family:"Noto Sans CJK HK","Noto Sans HK","PingFang HK",sans-serif}
section{width:210mm;height:297mm;padding:17mm 17mm 16mm;break-after:page;overflow:hidden;position:relative;line-height:1.62}
section:last-child{break-after:auto}h1{font-size:2.05em;line-height:1.25;margin:0 0 .35em}h2{font-size:1.72em;line-height:1.25;margin:0 0 .6em}
h1,h2{padding-bottom:.28em;border-bottom:1px solid #d0d7de}p{margin:.62em 0}ul,ol{margin:.62em 0;padding-left:1.5em}li{margin:.34em 0}
img{display:block;width:100%;margin:1.1em 0}table{border-collapse:collapse;width:100%;margin:.8em 0;line-height:1.45;font-size:.93em}
th,td{border:1px solid #d0d7de;padding:.42em .62em;text-align:left;vertical-align:top}th{font-weight:700;background:#f6f8fa}thead:not(:has(th:not(:empty))){display:none}
blockquote{margin:.8em 0;padding:.05em 0 .05em .9em;border-left:4px solid #d0d7de}code{font:.88em monospace;background:#f3f4f6;padding:.1em .3em;border-radius:4px;overflow-wrap:anywhere}
a{color:#0969da}.short{white-space:nowrap}.todo{list-style:none;margin-left:-1.4em;padding-left:1.35em;text-indent:-1.35em}.box{display:inline-block;width:.82em;height:.82em;border:1.4px solid #57606a;border-radius:3px;margin-right:.45em;vertical-align:-.06em}
footer{position:absolute;right:17mm;bottom:8mm;font-size:9pt;color:#6e7781}"""
FIT = r"""
const {chromium}=require('playwright');(async()=>{const jobs=JSON.parse(process.argv[1]);const b=await chromium.launch();
const out=await Promise.all(jobs.map(async j=>{const p=await b.newPage();await p.goto('file://'+j.html);
 const r=await p.evaluate(({size,min,same})=>{const all=[...document.querySelectorAll('section')];
  const over=s=>Math.max(...[...s.children].filter(e=>e.tagName!=='FOOTER').map(e=>e.getBoundingClientRect().bottom))>s.querySelector('footer').getBoundingClientRect().top-10;
  const fit=s=>{let z=size;s.style.fontSize=z+'pt';while(over(s)&&z>min){z=Math.max(min,z-.25);s.style.fontSize=z+'pt'}return z};
  const best=all.map(fit),low=Math.min(...best);return all.map((s,i)=>{const z=same?low:best[i];s.style.fontSize=z+'pt';
  const box=s.getBoundingClientRect(),pad=parseFloat(getComputedStyle(s).paddingRight);
  const wide=[...s.querySelectorAll('*')].some(e=>e.tagName!=='FOOTER'&&e.getBoundingClientRect().right>box.right-pad+1.5);
  const h=s.querySelector('h1,h2');return {title:h?h.innerText:'',size:z,over:over(s),wide}})},j);
 await p.pdf({path:j.pdf,preferCSSPageSize:true,printBackground:true});return r}));await b.close();console.log(JSON.stringify(out))})();
"""


def source_problems(name, text):
    bad = []
    for link in re.findall(r"\]\((?!https?:|#)([^)\s]+)\)", text):
        if not os.path.exists(os.path.normpath(os.path.join(DOCS, link))):
            bad.append(f"{name}: missing {link}")
    for month, day, wd in re.findall(r"(?<![\d/])(\d{1,2})/(\d{1,2})（([一二三四五六日])）", text):
        month, day = int(month), int(day)
        if "一二三四五六日"[date(2026 if month >= 7 else 2027, month, day).weekday()] != wd:
            bad.append(f"{name}: {month}/{day} is not {wd}")
    for table in re.findall(r"(?:^\|.*\n)+", text, re.M):
        if len({len(row.strip()[1:-1].split("|")) for row in table.strip().split("\n")}) > 1:
            bad.append(f"{name}: uneven table {table[:40]!r}")
    return bad


def to_html(name, text):
    text = re.sub(r"\]\(img/", f"](file://{DOCS}/img/", text)
    text = re.sub(r"\]\(\.\./([^)]+)\)", lambda m: f"]({WEB}{m[1]})", text)
    pages = re.split(r"\n(?=## )", text)
    title = re.search(r"^# (.*)", text)[1]
    html = []
    for i, page in enumerate(pages, 1):
        lines, before = [], ""
        for line in page.split("\n"):  # Markdown wants a blank line before a list
            if re.match(r"(- |\d+\. )", line) and before and not re.match(r"(- |\d+\. |  )", before):
                lines.append("")
            lines.append(line)
            before = line
        body = markdown.markdown("\n".join(lines), extensions=["tables", "sane_lists"])
        body = body.replace("<li>[ ] ", '<li class="todo"><span class="box"></span>')
        # short cells stay on one line
        body = re.sub(r"<(t[dh])>((?:<[^>]+>|[^<]){0,60}?)</t[dh]>", lambda m: m[0] if len(re.sub(r"<[^>]+>", "", m[2])) > 7
                      else f'<{m[1]} class="short">{m[2]}</{m[1]}>', body)
        html.append(f"<section>{body}<footer>{title}　{i} / {len(pages)}</footer></section>")
    return title, len(pages), f'<!doctype html><html lang="zh-HK"><meta charset="utf-8"><title>{title}</title><style>{CSS}</style>{"".join(html)}</html>'


def main():
    out = os.path.abspath(sys.argv[1])
    os.makedirs(out, exist_ok=True)
    bad, jobs, topics = [], [], []
    for name, pdf, size, smallest, same in FILES:
        text = open(os.path.join(DOCS, name), encoding="utf-8").read()
        bad += source_problems(name, text)
        _, count, html = to_html(name, text)
        path = os.path.join(out, name.replace(".md", ".html"))
        open(path, "w", encoding="utf-8").write(html)
        topics.append(count)
        jobs.append({"html": path, "pdf": os.path.join(out, pdf), "size": size, "min": smallest, "same": same})
    run = subprocess.run(["node", "-e", FIT, json.dumps(jobs)], capture_output=True, text=True)
    if run.returncode:
        sys.exit(run.stderr)
    for job, count, pages in zip(jobs, topics, json.loads(run.stdout)):
        real = int(re.search(r"Pages:\s+(\d+)", subprocess.run(["pdfinfo", job["pdf"]], capture_output=True, text=True).stdout)[1])
        print(f"{os.path.basename(job['pdf'])}: {count} topics, {real} pages")
        for page in pages:
            flags = [w for w, on in (("DOES NOT FIT", page["over"]), ("TOO WIDE", page["wide"])) if on]
            print(f"   {page['size']:5.2f}pt  {page['title']}  {' '.join(flags)}")
            bad += [f"{job['pdf']}: {page['title']} {f}" for f in flags]
        if real != count:
            bad.append(f"{job['pdf']}: {real} pages for {count} topics")
        os.remove(job["html"])
    if bad:
        sys.exit("\nPROBLEMS\n" + "\n".join(bad))
    print("no problems")


if __name__ == "__main__":
    main()
