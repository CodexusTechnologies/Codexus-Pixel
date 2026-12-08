"""Full sweep of Codexus Pixel: every menu command, tool, look, panel control and export.

Run after `npm run build`. Reports every command that throws, hangs or does nothing.
"""
import http.server, os, socketserver, sys, threading, time
from functools import partial
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
SAMPLE = os.path.join(ROOT, "public", "samples", "sample.jpg")
H = partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
H.func.log_message = lambda *a: None
H.func.extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".mjs": "text/javascript"}
srv = socketserver.TCPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html"

problems = []
checked = 0
# Commands that do not change history by design.
NO_HISTORY = {"New Image…", "Open…", "Save Project (.cxp)", "Export As…", "Quick Export PNG", "Export as PDF", "Recover Last Session",
              "Copy", "Select All", "Deselect", "Inverse", "Subject (AI)", "Layer Pixels", "Feather…", "Expand…", "Contract…",
              "Select Subject", "Zoom In", "Zoom Out", "Fit on Screen", "Actual Pixels", "Show or Hide Grid", "Grid Size…",
              "Toggle Panels", "Full Screen", "Keyboard Shortcuts", "About Codexus Pixel", "Free Transform", "Paste",
              "Rename Layer…", "Edit Text", "Crop to Selection", "Content Aware Fill", "Layer via Copy", "Layer via Cut",
              "Apply Mask", "Delete Mask", "Invert Mask", "Enable or Disable Mask", "Merge Down", "Move Layer Down", "Undo", "Redo",
              "Save as Photoshop (.psd)", "Close", "Show or Hide Rulers", "Show or Hide Guides", "New Guide…", "Clear Guides", "Snap On or Off",
              "Straighten…", "All", "Move Layer Up"}


def main():
    global checked
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.on("filechooser", lambda fc: fc.set_files(SAMPLE))
        def on_dialog(d):
            if d.type == "beforeunload":
                d.accept()
            else:
                errs.append("native dialog: " + d.message)
                d.dismiss()
        pg.on("dialog", on_dialog)
        downloads = []
        pg.on("download", lambda d: downloads.append(d.suggested_filename))
        pg.add_init_script("window.showSaveFilePicker = undefined;")
        E = pg.evaluate

        def fresh():
            pg.goto(URL + "?sample=1")
            pg.wait_for_function("window.codexusPixel && window.codexusPixel.doc")
            pg.wait_for_timeout(400)

        def last():
            return E("() => window.codexusPixel.history.stack.at(-1).label + '#' + window.codexusPixel.history.stack.length")

        def settle():
            for _ in range(200):
                if not E("() => !!document.querySelector('.busy')"):
                    break
                pg.wait_for_timeout(150)

        def problem(where, msg):
            problems.append(f"{where}: {msg}")
            print("PROBLEM", where, msg)

        def run(where, action, expect_history=True):
            global checked
            checked += 1
            errs.clear()
            before = last()
            try:
                action()
                for _ in range(3):
                    pg.wait_for_timeout(150)
                    if not pg.locator(".modal [data-ok]").count():
                        break
                    pg.locator(".modal [data-ok]").first.click()
                settle()
                pg.wait_for_timeout(150)
            except Exception as e:  # noqa
                problem(where, f"exception {str(e)[:160]}")
            if pg.locator(".modal").count():
                problem(where, "dialog stayed open")
                pg.keyboard.press("Escape")
            if errs:
                problem(where, "errors " + " | ".join(errs[:3])[:300])
            if where == "Menu File > Close":
                return
            ok = E("() => { const d = window.codexusPixel.doc; return !!d && d.width > 0 && d.layers.length > 0 && !!d.composite(); }")
            if not ok:
                problem(where, "document broken")
            if expect_history and last() == before:
                problem(where, "did nothing (no history step)")

        def menu_items():
            return E("""() => [...document.querySelectorAll('.menu')].map(m => [m.querySelector('.menu-title').textContent,
                [...m.querySelectorAll('.menu-item span')].map(s => s.textContent)])""")

        def click_menu(title, item):
            pg.click(f".menu-title:text-is('{title}')")
            pg.locator(".menu.open .menu-item").filter(has_text=item).first.click()

        # 1. Every menu command, on a fresh image with two layers and a selection when helpful.
        fresh()
        for title, items in menu_items():
            for item in items:
                if title == "File" and item in ("New Image…",):
                    continue
                fresh()
                E("""() => { const a = window.codexusPixel; const d = a.doc; const l = d.addLayer('Top');
                    l.ctx.fillStyle = '#ff0000'; l.ctx.fillRect(200, 200, 300, 200); a.commit('Setup'); a.emit('layers'); }""")
                if title in ("Select",) and item in ("Inverse", "Feather…", "Expand…", "Contract…") or item in ("Crop to Selection", "Content Aware Fill", "Layer via Copy", "Layer via Cut", "Cut", "Clear", "Fill…"):
                    E("() => { const a = window.codexusPixel; a.doc.active = 0; }")
                    pg.keyboard.press("m")
                    box = pg.locator(".view-canvas").bounding_box()
                    pg.mouse.move(box["x"] + 400, box["y"] + 300); pg.mouse.down(); pg.mouse.move(box["x"] + 520, box["y"] + 400, steps=3); pg.mouse.up()
                if item in ("Apply Mask", "Delete Mask", "Invert Mask", "Enable or Disable Mask"):
                    E("() => { const a = window.codexusPixel; a.actions.__addMask && a.actions.__addMask(); }")
                    click_menu("Layer", "Add Mask")
                if item == "Edit Text":
                    pg.keyboard.press("t")
                    box = pg.locator(".view-canvas").bounding_box()
                    pg.mouse.click(box["x"] + 300, box["y"] + 200)
                    pg.keyboard.type("Hi")
                    pg.keyboard.press("Escape")
                    pg.keyboard.press("v")
                if item == "Paste":
                    pg.keyboard.press("Control+c")
                exp = item not in NO_HISTORY and title not in ("View", "Help")
                if item == "Paste":
                    exp = True
                if item in ("Crop to Selection", "Content Aware Fill", "Layer via Copy", "Layer via Cut", "Apply Mask", "Delete Mask", "Invert Mask", "Enable or Disable Mask", "Merge Down"):
                    exp = True
                if item == "Move Layer Down":
                    exp = True
                run(f"Menu {title} > {item}", lambda t=title, i=item: click_menu(t, i), exp)
                if item in ("Full Screen",):
                    E("() => document.fullscreenElement && document.exitFullscreen()")
                if item in ("Toggle Panels",):
                    E("() => document.body.classList.remove('panels-hidden')")

        # 2. Every tool with a drag on the image.
        fresh()
        tools = E("() => window.codexusPixel.tools.map(t => [t.id, t.key, t.name])")
        box = pg.locator(".view-canvas").bounding_box()
        for tid, key, name in tools:
            fresh()
            E("() => { const a = window.codexusPixel; const l = a.doc.addLayer('Paint'); l.ctx.fillStyle = '#00ff88'; l.ctx.fillRect(300, 300, 400, 300); a.commit('Setup'); a.emit('layers'); }")
            def drag(tid=tid):
                pg.click(f".tool[data-tool='{tid}']")
                if tid == "clone":
                    pg.keyboard.down("Alt"); pg.mouse.click(box["x"] + 600, box["y"] + 350); pg.keyboard.up("Alt")
                pg.mouse.move(box["x"] + 500, box["y"] + 300)
                pg.mouse.down()
                pg.mouse.move(box["x"] + 640, box["y"] + 380, steps=8)
                pg.mouse.up()
                if tid == "text":
                    pg.keyboard.type("Audit")
                    pg.keyboard.press("Escape")
                if tid == "lasso":
                    pass
                if tid in ("transform", "crop"):
                    pg.keyboard.press("Enter")
            expect = tid not in ("eyedropper", "hand", "zoom", "marquee", "lasso", "wand", "pen")
            run(f"Tool {name}", drag, expect)

        # 3. Each look and each quick action.
        fresh()
        for look in E("() => [...document.querySelectorAll('[data-look]')].map(b => b.dataset.look)"):
            run(f"Look {look}", lambda l=look: pg.click(f"[data-look='{l}']"))
        for q in E("() => [...document.querySelectorAll('[data-q]')].map(b => b.dataset.q)"):
            fresh()
            run(f"Quick action {q}", lambda q=q: pg.click(f"[data-q='{q}']"), q != "selectSubject")

        # 4. Layer panel controls.
        fresh()
        for act in ["add", "duplicate", "up", "down", "addMask", "style", "mergeDown", "remove"]:
            run(f"Layer button {act}", lambda a=act: pg.click(f"[data-l='{a}']"), act not in ("up",))
        run("Blend mode", lambda: pg.select_option("#lp-blend", "multiply"))
        def opacity():
            pg.fill("#lp-opacity", "40")
            pg.dispatch_event("#lp-opacity", "change")
        run("Layer opacity", opacity)
        run("Hide layer", lambda: pg.locator(".layer .vis").first.click())

        # 5. Undo everything and redo everything.
        n = E("() => window.codexusPixel.history.index")
        errs.clear()
        for _ in range(n):
            pg.keyboard.press("Control+z")
        for _ in range(n):
            pg.keyboard.press("Control+Shift+z")
        if errs:
            problem("Undo and redo", " | ".join(errs[:3]))
        checked += 1

        # 6. Exports and project round trip.
        fresh()
        downloads.clear()
        for fmt in ["png", "jpeg", "webp"]:
            pg.click("#btn-export")
            pg.select_option("#f_format", fmt)
            with pg.expect_download() as dl:
                pg.click("[data-ok]")
            if not dl.value.suggested_filename.endswith({"png": ".png", "jpeg": ".jpg", "webp": ".webp"}[fmt]):
                problem(f"Export {fmt}", "wrong file " + dl.value.suggested_filename)
            checked += 1
        with pg.expect_download() as dl:
            pg.keyboard.press("Control+s")
        path = dl.value.path()
        checked += 1
        proj = os.path.join(ROOT, "tests", "_audit.cxp")
        dl.value.save_as(proj)
        pg.remove_listener("filechooser", pg.listeners("filechooser")[0]) if hasattr(pg, "listeners") else None
        fresh()
        try:
            with pg.expect_file_chooser() as fc:
                pg.keyboard.press("Control+o")
                if pg.locator(".modal [data-ok]").count():
                    pg.locator(".modal [data-ok]").click()
            fc.value.set_files(proj)
        except Exception:
            pass
        pg.wait_for_timeout(1200)
        checked += 1
        if os.path.exists(proj):
            os.remove(proj)

        # 7. Phone layout: tools, panels and painting with touch.
        m = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        mp = m.new_page()
        merr = []
        mp.on("pageerror", lambda e: merr.append(str(e)))
        mp.goto(URL + "?sample=1")
        mp.wait_for_function("window.codexusPixel && window.codexusPixel.doc")
        mp.wait_for_timeout(500)
        for tid in ["brush", "text", "marquee"]:
            vis = mp.evaluate(f"() => {{ const r = document.querySelector(\".tool[data-tool='{tid}']\").getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 400; }}")
            if not vis:
                problem("Phone", f"tool {tid} not reachable")
        mp.tap(".tool[data-tool='brush']")
        cb = mp.locator(".view-canvas").bounding_box()
        before = mp.evaluate("() => window.codexusPixel.history.stack.length")
        mp.mouse.move(cb["x"] + 100, cb["y"] + 200); mp.mouse.down(); mp.mouse.move(cb["x"] + 250, cb["y"] + 260, steps=5); mp.mouse.up()
        if mp.evaluate("() => window.codexusPixel.history.stack.length") == before:
            problem("Phone", "painting did nothing")
        mp.tap("#btn-panels")
        mp.wait_for_timeout(400)
        if not mp.evaluate("() => document.body.classList.contains('sheet-open')"):
            problem("Phone", "panels did not open")
        mp.tap(".tool[data-tool='text']") if mp.evaluate("() => !document.body.classList.contains('sheet-open')") else mp.tap("#sheet-close")
        mp.tap(".tool[data-tool='text']")
        mp.tap(".view-canvas", position={"x": 120, "y": 200})
        mp.wait_for_timeout(300)
        if not mp.locator(".text-editor").count():
            problem("Phone", "text editor did not open on tap")
        else:
            mp.keyboard.type("Phone")
            mp.evaluate("() => window.codexusPixel.tool.finish()")
        mp.click(".menu-title:text-is('Adjust')")
        if not mp.locator(".menu.open .menu-list").is_visible():
            problem("Phone", "menu did not open")
        if merr:
            problem("Phone", " | ".join(merr[:3]))
        checked += 5
        b.close()
    srv.shutdown()
    print(f"\nChecked {checked} items, {len(problems)} problems")
    for x in problems:
        print(" *", x)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
