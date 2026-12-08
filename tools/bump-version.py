#!/usr/bin/env python3
"""Stamp a new ?v= version on every asset link in docs/.

GitHub Pages caches files for ~10 minutes, so after a release a visitor could
get the new page with an old script or stylesheet. Each release gets a fresh
version so the browser fetches matching files. Run before every release.
"""
import pathlib
import re
import time

DOCS = pathlib.Path(__file__).resolve().parent.parent / "docs"
version = time.strftime("%Y%m%d%H%M")
pattern = re.compile(r"(\.(?:css|js|txt|json))\?v=\d+")
for path in [DOCS / "index.html", *DOCS.glob("*.js")]:
    text = path.read_text()
    new = pattern.sub(rf"\1?v={version}", text)
    if new != text:
        path.write_text(new)
print("version", version)
