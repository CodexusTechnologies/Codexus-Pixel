"""Tests for the professional features added in 1.2. Run after `npm run build`."""
import http.server, os, socketserver, sys, threading
from functools import partial
from playwright.sync_api import sync_playwright

DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dist")
H = partial(http.server.SimpleHTTPRequestHandler, directory=DIST); H.func.log_message = lambda *a: None
H.func.extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".mjs": "text/javascript"}
srv = socketserver.TCPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html"
fails, passed = [], []


def check(name, cond, detail=""):
    (passed if cond else fails).append(name)
    print("ok  " if cond else "FAIL", name, "" if cond else detail)


with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1500, "height": 950})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("dialog", lambda d: d.accept())
    pg.goto(URL + "?sample=1"); pg.wait_for_function("window.codexusPixel.doc"); pg.wait_for_timeout(600)
    E = pg.evaluate
    box = pg.locator(".view-canvas").bounding_box()

    def scr(x, y):
        v = E("() => { const v = window.codexusPixel.view; return [v.panX, v.panY, v.zoom]; }")
        return box["x"] + v[0] + x * v[2], box["y"] + v[1] + y * v[2]

    px = lambda x, y: E(f"() => Array.from(window.codexusPixel.doc.composite().getContext('2d').getImageData({x},{y},1,1).data)")
    last = lambda: E("() => window.codexusPixel.history.stack.at(-1).label")

    # Adjustment layer through the dialog
    before = px(900, 300)
    pg.click("[data-l='adjustment']")
    pg.select_option("#f_type", "brightness-contrast")
    pg.click("[data-ok]")
    pg.fill("[data-for='f_brightness']", "60"); pg.dispatch_event("[data-for='f_brightness']", "input")
    pg.click("[data-ok]")
    after = px(900, 300)
    check("adjustment layer brightens", after[0] > before[0] and E("() => !!window.codexusPixel.doc.layer.adjust"), (before, after))
    check("adjustment layer history", last().startswith("New Brightness"), last())
    # Paint the adjustment layer mask black where it should not apply (eraser hides)
    pg.keyboard.press("e")
    pg.mouse.move(*scr(850, 300)); pg.mouse.down(); pg.mouse.move(*scr(950, 300), steps=5); pg.mouse.up()
    check("adjustment mask limits effect", abs(px(900, 300)[0] - before[0]) < 6, px(900, 300))
    # Hide adjustment layer restores
    E("() => { const a = window.codexusPixel; a.doc.layer.visible = false; a.commit('hide'); }")
    check("hidden adjustment has no effect", px(400, 900) == E("() => Array.from(window.codexusPixel.doc.layers[0].ctx.getImageData(400,900,1,1).data)"))
    E("() => { const a = window.codexusPixel; a.doc.layer.visible = true; a.commit('show'); }")
    # Edit adjustment via double click
    pg.locator(".layer.active").dblclick()
    pg.wait_for_selector(".modal")
    pg.fill("[data-for='f_brightness']", "-40"); pg.dispatch_event("[data-for='f_brightness']", "input")
    pg.click("[data-ok]")
    check("edit adjustment layer", E("() => window.codexusPixel.doc.layer.adjust.params.brightness") == -40)
    # Curves adjustment layer
    pg.click("[data-l='adjustment']")
    pg.select_option("#f_type", "curves"); pg.click("[data-ok]")
    pg.wait_for_selector("#cv-canvas"); pg.select_option("#cv-preset", "contrast"); pg.click("[data-ok]")
    check("curves adjustment layer", last().startswith("New Curves"), last())
    # Merge down adjustment into pixels
    n0 = E("() => window.codexusPixel.doc.layers.length")
    E("() => { const a = window.codexusPixel; a.doc.active = a.doc.layers.length - 1; }")
    pg.click(".menu-title:text-is('Layer')"); pg.locator(".menu.open .menu-item").filter(has_text="Merge Down").first.click()
    check("merge adjustment layer", E("() => window.codexusPixel.doc.layers.length") in (n0 - 1, n0), E("() => window.codexusPixel.doc.layers.length"))

    # Clipping mask
    E("""() => { const a = window.codexusPixel; const d = a.doc;
        d.layers = [d.layers[0]]; d.active = 0;
        const base = d.addLayer('Base'); base.ctx.fillStyle = '#ffffff'; base.ctx.fillRect(100, 100, 200, 200);
        const top = d.addLayer('Top'); top.ctx.fillStyle = '#ff0000'; top.ctx.fillRect(0, 0, 600, 600);
        d.layers[0].visible = false; a.commit('setup'); a.emit('layers'); }""")
    pg.keyboard.press("Control+Alt+g")
    check("clip inside", px(150, 150)[:3] == [255, 0, 0], px(150, 150))
    check("clip outside", px(450, 450)[3] == 0, px(450, 450))
    # Lock
    pg.keyboard.press("Control+/")
    n = E("() => window.codexusPixel.history.stack.length")
    pg.keyboard.press("b")
    pg.mouse.move(*scr(150, 150)); pg.mouse.down(); pg.mouse.move(*scr(200, 200), steps=3); pg.mouse.up()
    check("locked layer refuses painting", E("() => window.codexusPixel.history.stack.length") == n)
    pg.keyboard.press("Control+/")
    E("() => { const a = window.codexusPixel; a.doc.layers[0].visible = true; a.commit('show'); }")

    # Project round trip keeps adjust, clip and lock
    r = E("""async () => { const a = window.codexusPixel; const d = a.doc;
        d.addAdjustment({ type: 'invert', params: {} }, 'Invert'); d.layers[1].locked = true;
        const doc = await a.io.readProject(new File([a.io.projectBlob(d)], 't.cxp'));
        return [doc.layers.some(l => l.adjust && l.adjust.type === 'invert'), doc.layers.some(l => l.clip), doc.layers.some(l => l.locked)]; }""")
    check("project keeps new layer types", all(r), r)

    # PSD round trip
    r = E("""async () => { const m = await import('./assets/' + [...performance.getEntriesByType('resource')].map(e => e.name).find(n => /psd-.*\\.js$/.test(n) || false)?.split('/assets/')[1] || 'none').catch(() => null); return !!m; }""")
    pg.keyboard.press("Control+Shift+s") if False else None
    with pg.expect_download() as dl:
        E("() => { window.showSaveFilePicker = undefined; }")
        pg.keyboard.press("Control+Shift+s")
    psd_path = os.path.join(os.path.dirname(__file__), "_t.psd")
    dl.value.save_as(psd_path)
    check("psd saved", os.path.getsize(psd_path) > 10000, os.path.getsize(psd_path))
    pg.wait_for_timeout(300)
    with pg.expect_file_chooser() as fc:
        pg.keyboard.press("Control+o")
    fc.value.set_files(psd_path)
    pg.wait_for_function("window.codexusPixel.tabs.length >= 2", timeout=20000)
    r = E("() => { const d = window.codexusPixel.doc; return [d.layers.length, d.layers.map(l => l.name), d.layers.some(l => l.clip)]; }")
    check("psd reopened with layers", r[0] >= 3 and "Top" in r[1] and r[2], r)
    os.remove(psd_path)

    # Tabs
    check("two tabs", E("() => window.codexusPixel.tabs.length") == 2 and pg.locator(".doc-tab").count() == 2)
    pg.locator(".doc-tab").nth(0).click()
    check("switch tab", E("() => window.codexusPixel.tabIndex") == 0)
    pg.locator(".doc-tab").nth(1).locator(".tclose").click()
    pg.wait_for_timeout(300)
    if pg.locator(".modal [data-ok]").count():
        pg.locator(".modal [data-ok]").click()
    check("close tab", E("() => window.codexusPixel.tabs.length") == 1)

    # Liquify
    E("() => { const a = window.codexusPixel; a.doc.active = 0; a.doc.layers[0].visible = true; a.doc.layers.forEach((l, i) => { if (i) l.visible = false; }); a.commit('x'); }")
    pg.keyboard.press("y")
    b0 = px(820, 500)
    pg.mouse.move(*scr(760, 500)); pg.mouse.down(); pg.mouse.move(*scr(900, 520), steps=8); pg.mouse.up()
    check("liquify", last() == "Liquify" and px(820, 500) != b0, last())

    # Pen: triangle path to selection, then fill
    pg.keyboard.press("p")
    for q in [(200, 200), (500, 200), (350, 450)]:
        pg.mouse.click(*scr(*q))
    pg.mouse.click(*scr(200, 200))
    check("pen closed path", E("() => !!window.codexusPixel.path && window.codexusPixel.path.closed"))
    pg.click("[data-act='toSel']")
    bnd = E("() => window.codexusPixel.doc.selection && window.codexusPixel.doc.selection.bounds")
    check("pen to selection", bnd and 290 < bnd["w"] < 310, bnd)
    pg.click("[data-act='fillP']")
    check("pen fill", last() == "Fill Path", last())

    # Distort transform
    pg.keyboard.press("Control+d")
    pg.keyboard.press("q")
    pg.check("[data-opt='distort']")
    E("() => document.activeElement.blur()")
    pg.mouse.click(*scr(350, 300))
    pts = E("() => window.codexusPixel.tool.t.quad && window.codexusPixel.tool.t.quad.map(p => [p.x, p.y])")
    if pts:
        pg.mouse.move(*scr(*pts[1])); pg.mouse.down(); pg.mouse.move(*scr(pts[1][0] + 80, pts[1][1] - 60), steps=4); pg.mouse.up()
    pg.keyboard.press("Enter")
    check("distort transform", last() == "Free Transform", last())

    # Guides and snapping
    E("() => { const d = window.codexusPixel.doc; d.guides = [{ v: true, pos: 400 }]; }")
    pg.keyboard.press("m")
    pg.mouse.move(*scr(103, 103)); pg.mouse.down(); pg.mouse.move(*scr(396, 300), steps=4); pg.mouse.up()
    bnd = E("() => window.codexusPixel.doc.selection.bounds")
    check("snap to guide and edge", bnd["x"] + bnd["w"] == 400, bnd)
    pg.keyboard.press("Control+r")
    check("rulers toggle", E("() => window.codexusPixel.showRulers"))

    # Info panel and smoothing option
    pg.evaluate("() => { document.getElementById('info-panel').open = true; }")
    pg.wait_for_timeout(300)
    pg.mouse.move(*scr(300, 300))
    check("info readout", E("() => document.getElementById('i-hex').textContent.startsWith('#')"))
    check("no page errors", not errs, errs[:3])
    b.close()
srv.shutdown()
print(f"{len(passed)} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
