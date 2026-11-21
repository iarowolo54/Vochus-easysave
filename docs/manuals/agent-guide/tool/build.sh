#!/bin/bash
# Builds "Vochus Easy Save - Agent guide.pdf" from guide.html and copies it to public/downloads,
# where the agent app's "How to use the app" link opens it.
# Needs: Google Chrome, poppler (pdftotext), Python with pypdf and Pillow, and
#   (cd tool && npm install --no-save --no-package-lock playwright-core@1.56.1)
set -e
cd "$(dirname "$0")/.."
OUT="$PWD/../Vochus Easy Save - Agent guide.pdf"
mkdir -p .build/shots

# Phone-sized pictures keep the file small for agents on mobile data (52 mm wide at about 300 dpi).
/opt/homebrew/bin/python3 - <<'PY'
import glob, os
from PIL import Image
for f in glob.glob('shots/*.png'):
    im = Image.open(f).convert('RGB')
    w = 600; im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save('.build/shots/' + os.path.basename(f)[:-4] + '.jpg', quality=74, optimize=True)
PY
sed -e 's#src="shots/\([^"]*\)\.png"#src=".build/shots/\1.jpg"#g' guide.html > _build.html

# Pass 1 finds the page each chapter starts on, pass 2 prints those numbers in the contents.
node tool/pdf.js "$PWD/_build.html" "$PWD/.build/pass1.pdf"
/opt/homebrew/bin/python3 - <<'PY'
import subprocess, re
t = subprocess.run(['pdftotext', '-layout', '.build/pass1.pdf', '-'], capture_output=True, text=True).stdout
found = {}
for i, pg in enumerate(t.split('\f')):
    for m in re.finditer(r'^\s*Chapter (\d+)\s*$', pg, re.M): found.setdefault(int(m.group(1)), i + 1)
s = open('_build.html').read()
for k, v in found.items(): s = s.replace('{p%d}' % k, str(v))
open('_build.html', 'w').write(s)
open('.build/pages.txt', 'w').write('\n'.join(f'{k} {v}' for k, v in sorted(found.items())))
print(found)
PY
node tool/pdf.js "$PWD/_build.html" "$OUT"

# Bookmarks, so phone PDF viewers show a chapter list too.
/opt/homebrew/bin/python3 - "$OUT" <<'PY'
import sys, re, pypdf
out = sys.argv[1]
titles = dict(re.findall(r'<span class="n">(\d+)</span><span class="t">([^<]+)</span>', open('guide.html').read()))
pages = dict(l.split() for l in open('.build/pages.txt').read().splitlines())
w = pypdf.PdfWriter(clone_from=out)
w.add_outline_item('Contents', 1)
for n in sorted(pages, key=int):
    w.add_outline_item(f'{n}. ' + titles[n].replace('&amp;', '&'), int(pages[n]) - 1)
w.page_mode = '/UseOutlines'
w.write(out)
PY

cp "$OUT" ../../../public/downloads/vochus-agent-guide.pdf
pdfinfo "$OUT" | grep -E 'Pages|File size'
rm -rf _build.html .build
