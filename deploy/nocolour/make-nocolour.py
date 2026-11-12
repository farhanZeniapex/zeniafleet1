#!/usr/bin/env python3
"""
Build the admin console WITHOUT the held colour / theme work (Ledger Light pass,
ZeniaFleets logo palette, Theme editor). Everything else in admin/ ships as is:
R6/R7 rental screens, the Control Center, security pages.

    python3 deploy/nocolour/make-nocolour.py <out_dir>
    (then: cd <out_dir> && npx vite build)

How: copy admin/ to out_dir (node_modules symlinked), overlay the pre-colour copies
kept in deploy/nocolour/files/, then reverse the few colour edits that live inside
files which also carry other work. Every step asserts it applied, so a later edit
that moves the code fails loudly here instead of silently shipping colours.

When the colours are approved, stop using this script and build admin/ directly.
"""
import os, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ADMIN = os.path.join(ROOT, "admin")
FILES = os.path.join(ROOT, "deploy", "nocolour", "files")


def main(out):
    if os.path.exists(out):
        shutil.rmtree(out)
    shutil.copytree(ADMIN, out, ignore=shutil.ignore_patterns("node_modules", "dist"))
    os.symlink(os.path.join(ADMIN, "node_modules"), os.path.join(out, "node_modules"))

    # 1. whole-file overlays (files the colour work owned outright)
    for dp, _, fn in os.walk(FILES):
        for f in fn:
            src = os.path.join(dp, f)
            rel = os.path.relpath(src, FILES)
            shutil.copyfile(src, os.path.join(out, rel))

    def edit(rel, old, new, count=1):
        p = os.path.join(out, rel)
        s = open(p, encoding="utf8").read()
        assert old in s, f"{rel}: expected text not found: {old[:70]!r}"
        open(p, "w", encoding="utf8").write(s.replace(old, new, count))

    # 2. shell.css: keep the modal-centring bug fix (not a colour change)
    edit("src/theme/shell.css",
         ".page-enter { animation: ds-fade-up var(--t-slow) var(--ease-out) both; }",
         "/* `backwards`, NOT `both`: a fill that keeps the final transform turns the page\n"
         "   into the containing block for every position:fixed child, so modals centred\n"
         "   inside the (tall) page and opened off-screen. */\n"
         ".page-enter { animation: ds-fade-up var(--t-slow) var(--ease-out) backwards; }")

    # 3. ledger.css is the Ledger Light lock file: drop it (main.jsx overlay no longer imports it)
    lp = os.path.join(out, "src/theme/ledger.css")
    if os.path.exists(lp):
        os.remove(lp)

    # 4. white-label page: pre-R6 page + R6's live branding refresh, no Theme card
    edit("src/pages/SettingsWhiteLabel.jsx",
         'const save = async () => { try { await api("/settings/branding", { method: "PUT", body: f }); reload(); onSaved(); } catch (e) { setErr(e.message); } };',
         '// the shell re-reads the branding on this event, so the new colour applies across the console at once\n'
         '  const save = async () => { try { await api("/settings/branding", { method: "PUT", body: f }); reload(); onSaved(); window.dispatchEvent(new Event("zenia:branding-changed")); } catch (e) { setErr(e.message); } };')
    edit("src/pages/SettingsWhiteLabel.jsx",
         "setLogo(j.logo); onSaved(); } catch (er)",
         'setLogo(j.logo); onSaved(); window.dispatchEvent(new Event("zenia:branding-changed")); } catch (er)')

    # 5. App.jsx: palette loader back to the single primary colour (routes untouched)
    new_loader = '''    const loadBrand = () => api("/settings/branding").then((r) => {
      setBranding(r.branding || null);
      // the tenant palette (Settings > Theme); primary_color is the legacy single colour
      const theme = { ...(r.branding?.theme || {}), primary: r.branding?.theme?.primary || r.branding?.primary_color };
      applyTheme(theme);
      try { localStorage.setItem("zf_theme", JSON.stringify(theme)); } catch {}
    }).catch(() => {});'''
    old_loader = '''    const loadBrand = () => api("/settings/branding").then((r) => { setBranding(r.branding || null); applyBrandColor(r.branding?.primary_color); }).catch(() => {});'''
    edit("src/App.jsx", new_loader, old_loader)
    edit("src/App.jsx", 'import { applyTheme } from "./theme/brand.js";', 'import { applyBrandColor } from "./theme/brand.js";')
    app = open(os.path.join(out, "src/App.jsx"), encoding="utf8").read()
    assert "applyTheme" not in app and "zf_theme" not in app, "App.jsx still references the theme editor"

    # 6. components.css: drop the Theme-editor block, keep everything after it
    p = os.path.join(out, "src/theme/components.css")
    c = open(p, encoding="utf8").read()
    i = c.find("/* ---- theme editor (Settings > White-label > Theme)")
    if i != -1:
        j = c.find(".evph", i)
        k = c.rfind("\n/*", i, j) if j != -1 else -1
        end = k if k > i else (j if j != -1 else len(c))
        c = c[:i].rstrip() + "\n\n" + c[end:].lstrip("\n")
    assert "theme-ed" not in c
    open(p, "w", encoding="utf8").write(c)

    # 7. nothing may still import the dropped file or the editor API
    for dp, _, fn in os.walk(os.path.join(out, "src")):
        for f in fn:
            if f.endswith((".js", ".jsx", ".css")):
                s = open(os.path.join(dp, f), encoding="utf8").read()
                assert "ledger.css" not in s, f"{f} still imports ledger.css"
                assert "THEME_PRESETS" not in s, f"{f} still uses the theme editor"
    print("no-colour source ready:", out)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: make-nocolour.py <out_dir>")
    main(os.path.abspath(sys.argv[1]))
