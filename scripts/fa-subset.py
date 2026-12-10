# Builds public/shared/fa-lite.{css,woff2}: Font Awesome reduced to the icons the app uses (155 KB -> a few KB; matters on 2G).
# Run after adding new icons:  python3 scripts/fa-subset.py   (needs: pip install fonttools brotli)
import re, glob, os
from fontTools import subset
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FA = R + "/node_modules/@fortawesome/fontawesome-free"
css = open(FA + "/css/all.min.css").read()
icons = {}
for m in re.finditer(r'((?:\.fa-[a-z0-9-]+,?)+)\{--fa:"\\([0-9a-f]+)"\}', css):
    for n in re.findall(r"\.fa-([a-z0-9-]+)", m.group(1)): icons[n] = m.group(2)
words = set()
for f in glob.glob(R + "/public/**/*", recursive=True) + glob.glob(R + "/mobile/**/*.html", recursive=True):
    if "/vendor/" in f or "/apks/" in f or "/models/" in f or not re.search(r"\.(html|js|css)$", f): continue
    words |= set(re.findall(r"[a-z0-9-]+", open(f, errors="ignore").read()))
words |= {w[3:] for w in words if w.startswith("fa-")}
used = {n: c for n, c in icons.items() if n in words}
opts = subset.Options(); opts.flavor = "woff2"; opts.layout_features = []; opts.notdef_outline = False
font = subset.load_font(FA + "/webfonts/fa-solid-900.woff2", opts)
s = subset.Subsetter(opts); s.populate(unicodes=[int(c, 16) for c in used.values()]); s.subset(font)
subset.save_font(font, R + "/public/shared/fa-lite.woff2", opts)
BR = {"android": "f17b"}  # brand icons (only the ones used); .fab
bf = subset.load_font(FA + "/webfonts/fa-brands-400.woff2", opts)
bs = subset.Subsetter(opts); bs.populate(unicodes=[int(c, 16) for c in BR.values()]); bs.subset(bf)
subset.save_font(bf, R + "/public/shared/fa-brands-lite.woff2", opts)
out = '@font-face{font-family:"FA Brands Lite";font-weight:400;font-display:swap;src:url(/shared/fa-brands-lite.woff2) format("woff2")}.fab{display:inline-block;font-style:normal;line-height:1;font-family:"FA Brands Lite";font-weight:400}.fab:before{content:var(--fa)}'
out += '@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900;font-display:swap;src:url(/shared/fa-lite.woff2) format("woff2")}'
out += '.fas,.fa-solid,.fa{-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;display:inline-block;font-style:normal;font-variant:normal;line-height:1;text-rendering:auto;font-family:"Font Awesome 6 Free";font-weight:900}'
out += ".fa-spin{animation:fa-spin 2s infinite linear}@keyframes fa-spin{to{transform:rotate(360deg)}}.fa-fw{text-align:center;width:1.25em}"
out += "".join('.fa-%s{--fa:"\\%s"}' % (n, c) for n, c in BR.items())
out += ".fa:before,.fas:before,.fa-solid:before{content:var(--fa)}"
out += "".join('.fa-%s{--fa:"\\%s"}' % (n, c) for n, c in sorted(used.items()))
open(R + "/public/shared/fa-lite.css", "w").write(out)
print(len(used), "icons;", os.path.getsize(R + "/public/shared/fa-lite.woff2"), "bytes font;", len(out), "bytes css")
