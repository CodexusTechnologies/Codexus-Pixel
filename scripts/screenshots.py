"""Captures the README screenshots from a production build.

Usage: npm run build && python3 scripts/screenshots.py
Requires: pip install playwright && python3 -m playwright install chromium
"""
import http.server
import os
import socketserver
import sys
import threading
from functools import partial

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(ROOT, "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)

Handler = partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
Handler.func.extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".mjs": "text/javascript"}
Handler.func.log_message = lambda *a: None
httpd = socketserver.TCPServer(("127.0.0.1", 0), Handler)
PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/index.html"
errors = []


def shot(page, name):
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(OUT, f"{name}.png"))
    print("saved", name)


def open_sample(page):
    page.goto(URL + "?sample=1")
    page.wait_for_function("window.codexusPixel && window.codexusPixel.doc")
    page.wait_for_timeout(1200)


def doc_point(page, x, y):
    box = page.locator(".view-canvas").bounding_box()
    v = page.evaluate("() => { const v = window.codexusPixel.view; return [v.panX, v.panY, v.zoom]; }")
    return box["x"] + v[0] + x * v[2], box["y"] + v[1] + y * v[2]


def menu(page, title, item):
    page.click(f".menu-title:text-is('{title}')")
    page.click(f".menu-item:has-text('{item}')")


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={"width": 1600, "height": 960}, device_scale_factor=1)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))

    page.goto(URL)
    page.wait_for_timeout(800)
    shot(page, "01-welcome")

    open_sample(page)
    shot(page, "02-editor")

    page.click("[data-look='golden']")
    page.wait_for_timeout(1500)
    shot(page, "03-looks")
    page.keyboard.press("Control+z")

    # AI background removal on the product photo
    page.goto(URL + "?sample=product")
    page.wait_for_function("window.codexusPixel && window.codexusPixel.doc")
    page.wait_for_timeout(800)
    page.click("[data-q='removeBackground']")
    page.wait_for_function("window.codexusPixel.history.stack.at(-1).label === 'Remove Background'", timeout=90000)
    page.wait_for_timeout(1200)
    shot(page, "04-ai-remove-background")
    page.click("[data-q='replaceBackground']")
    page.wait_for_selector(".modal")
    page.select_option("#f_kind", "gradient")
    page.evaluate("() => { const a = window.codexusPixel; a.setPrimary('#3fd0ff'); a.setSecondary('#6d28d9'); }")
    page.click("[data-ok]")
    page.wait_for_function("window.codexusPixel.history.stack.at(-1).label === 'Replace Background'", timeout=90000)
    page.wait_for_timeout(1200)
    shot(page, "05-ai-new-background")

    # Inline text editing with style
    open_sample(page)
    page.evaluate("() => window.codexusPixel.setPrimary('#ffffff')")
    page.keyboard.press("t")
    page.select_option("[data-opt='align']", "center")
    page.fill("[data-opt='size']", "130")
    page.dispatch_event("[data-opt='size']", "input")
    page.evaluate("() => document.activeElement.blur()")
    page.mouse.click(*doc_point(page, 900, 210))
    page.wait_for_selector(".text-editor")
    page.keyboard.type("GOLDEN HOUR")
    page.wait_for_timeout(400)
    shot(page, "06-text")
    page.keyboard.press("Escape")
    page.evaluate("""() => { const a = window.codexusPixel; const l = a.doc.layer; l.fx.shadow.on = true; l.fx.shadow.blur = 30; l.fx.shadow.y = 12; l.fx.glow.on = true; l.fx.glow.color = '#ffb35c'; l.fx.glow.size = 40; a.commit('Layer Style'); a.emit('layers'); }""")
    page.evaluate("() => document.activeElement.blur()")
    page.click("[data-l='style']")
    page.wait_for_selector(".modal")
    shot(page, "07-layer-style")
    page.click("[data-ok]")

    page.keyboard.press("q")
    page.mouse.click(*doc_point(page, 900, 230))
    page.evaluate("() => { const t = window.codexusPixel.tool; t.t.rot = -0.12; t.t.sx = 1.1; t.t.sy = 1.1; t.preview(); }")
    page.wait_for_timeout(300)
    shot(page, "08-transform")
    page.keyboard.press("Enter")

    page.evaluate("() => { const a = window.codexusPixel; a.doc.active = 0; a.emit('layers'); }")
    page.keyboard.press("Control+m")
    page.wait_for_selector("#cv-canvas")
    page.select_option("#cv-preset", "contrast")
    page.wait_for_timeout(600)
    shot(page, "09-curves")
    page.click("[data-cancel]")

    page.keyboard.press("l")
    pts = [(250, 900), (700, 760), (1250, 820), (1500, 1100), (300, 1120)]
    page.mouse.move(*doc_point(page, *pts[0])); page.mouse.down()
    for q in pts[1:] + [pts[0]]:
        page.mouse.move(*doc_point(page, *q), steps=10)
    page.mouse.up()
    page.wait_for_timeout(300)
    shot(page, "10-selection")
    page.keyboard.press("Control+d")

    menu(page, "Filter", "Tilt Shift")
    page.wait_for_selector(".modal")
    page.wait_for_timeout(1500)
    shot(page, "11-filters")
    page.click("[data-cancel]")

    page.click(".menu-title:text-is('AI')")
    shot(page, "12-menu")
    page.mouse.click(5, 300)

    page.click("#btn-export")
    page.wait_for_selector(".modal")
    shot(page, "13-export")
    page.click("[data-cancel]")

    # Adjustment layers, info panel, rulers and guides
    open_sample(page)
    page.evaluate("""() => { const a = window.codexusPixel; const d = a.doc;
      const l = d.addAdjustment({ type: 'hue-saturation', params: { hue: -18, saturation: 35, lightness: 0 } }, 'Hue and Saturation');
      const c = d.addAdjustment({ type: 'curves', params: { curves: { rgb: [[0,0],[64,48],[192,214],[255,255]], r: [[0,0],[255,255]], g: [[0,0],[255,255]], b: [[0,20],[255,235]] } } }, 'Curves');
      const m = c.mask.getContext('2d'); const g = m.createLinearGradient(0, 0, 0, d.height); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      m.clearRect(0, 0, d.width, d.height); m.fillStyle = g; m.fillRect(0, 0, d.width, d.height);
      d.guides = [{ v: true, pos: 600 }, { v: true, pos: 1200 }, { v: false, pos: 400 }, { v: false, pos: 800 }];
      a.showRulers = true; a.commit('Adjustment Layers'); a.emit('layers'); }""")
    page.evaluate("() => { document.querySelectorAll('#sidebar details').forEach(x => { const t = x.querySelector('summary').textContent; x.open = /Layers|Info/.test(t); }); }")
    page.wait_for_timeout(1200)
    page.mouse.move(*doc_point(page, 900, 500))
    page.wait_for_timeout(300)
    shot(page, "16-adjustment-layers")

    page.keyboard.press("p")
    for q, drag in [((300, 950), None), ((700, 700), (900, 600)), ((1300, 760), (1500, 900)), ((1500, 1100), None)]:
        page.mouse.move(*doc_point(page, *q)); page.mouse.down()
        if drag:
            page.mouse.move(*doc_point(page, *drag), steps=4)
        page.mouse.up()
    page.mouse.move(*doc_point(page, 900, 1050))
    page.wait_for_timeout(300)
    shot(page, "17-pen-rulers-guides")
    page.keyboard.press("Escape")

    page.evaluate("() => { document.querySelectorAll('#sidebar details').forEach(x => { x.open = !/Info/.test(x.querySelector('summary').textContent); }); }")
    page.evaluate("() => { const a = window.codexusPixel; a.showRulers = false; a.doc.guides = []; }")
    page.keyboard.press("y")
    page.mouse.move(*doc_point(page, 810, 520))
    page.wait_for_timeout(200)
    shot(page, "18-liquify")

    # Several documents in tabs, one of them a layered product mockup made with distort
    page.evaluate("""async () => { const r = await fetch('./samples/product.jpg'); const blob = await r.blob();
      const f = new File([blob], 'Product Photo.jpg', { type: 'image/jpeg' }); window.__f = f; }""")
    page.evaluate("""async () => { const a = window.codexusPixel; const c = document.createElement('canvas');
      const bmp = await createImageBitmap(window.__f); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
      const { Doc } = { Doc: a.doc.constructor }; const d = new Doc(1600, 1000, { background: '#e9eef8', name: 'Mockup' });
      const card = d.addLayer('Card'); const x = card.ctx; x.fillStyle = '#ffffff'; x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowBlur = 40; x.fillRect(200, 150, 1200, 700);
      const photo = d.addLayer('Product'); photo.ctx.drawImage(c, 260, 210, 640, 480);
      photo.fx.shadow.on = true; photo.fx.shadow.blur = 30; photo.fx.shadow.y = 16;
      const t = d.addLayer('Title'); t.text = { font: 'Inter', size: 72, weight: '800', italic: false, align: 'left', value: 'Ocean Vase', x: 960, y: 260, color: '#1b2440', spacing: 0, lineHeight: 1.2 };
      const t2 = d.addLayer('Price'); t2.text = { font: 'Inter', size: 44, weight: '600', italic: false, align: 'left', value: 'Handmade ceramic, $49', x: 964, y: 380, color: '#2f6bff', spacing: 0, lineHeight: 1.3 };
      a.io.setDoc(d); }""")
    page.evaluate("""() => { const a = window.codexusPixel; const d = a.doc; for (const l of d.layers) if (l.text) { const t = l.text; const x = l.ctx; x.font = `${t.weight} ${t.size}px Inter, system-ui, sans-serif`; x.fillStyle = t.color; x.textBaseline = 'top'; x.fillText(t.value, t.x, t.y); } a.commit('Mockup'); a.emit('layers'); }""")
    page.wait_for_timeout(1000)
    shot(page, "19-tabs-mockup")

    # Phone layout
    m = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    mp = m.new_page()
    mp.on("pageerror", lambda e: errors.append(str(e)))
    open_sample(mp)
    shot(mp, "14-mobile-editor")
    mp.click("#btn-panels")
    mp.wait_for_timeout(600)
    shot(mp, "15-mobile-panels")

    # README banner built from the real editor screenshot.
    import base64
    def b64(path):
        with open(path, "rb") as f:
            return base64.b64encode(f.read()).decode()
    icon64 = b64(os.path.join(DIST, "icons", "icon-512.png"))
    shot64 = b64(os.path.join(OUT, "08-transform.png"))
    phone64 = b64(os.path.join(OUT, "15-mobile-panels.png"))
    b = browser.new_page(viewport={"width": 1600, "height": 760})
    b.set_content(f"""<html><body style="margin:0;width:1600px;height:760px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,sans-serif;
      background:radial-gradient(900px 500px at 15% 10%,rgba(63,208,255,.22),transparent 60%),radial-gradient(900px 600px at 95% 100%,rgba(47,107,255,.35),transparent 60%),#0b1020;color:#fff;position:relative">
      <div style="position:absolute;left:80px;top:150px;width:560px">
        <img src="data:image/png;base64,{icon64}" style="width:132px;height:132px;filter:drop-shadow(0 14px 40px rgba(47,107,255,.55))">
        <div style="font-size:74px;font-weight:800;letter-spacing:-2px;margin-top:22px">Codexus <span style="background:linear-gradient(135deg,#3fd0ff,#2f6bff);-webkit-background-clip:text;color:transparent">Pixel</span></div>
        <div style="font-size:28px;color:#b8c3e0;margin-top:14px;line-height:1.35">Photo editing, AI and design.<br>One creative studio for every device.</div>
        <div style="margin-top:34px;display:flex;gap:12px;font-size:15px;color:#cfe8ff;flex-wrap:wrap;max-width:560px">
          {''.join(f'<span style="border:1px solid #2b3a63;background:rgba(27,36,64,.8);padding:7px 14px;border-radius:30px">{p}</span>' for p in ['Windows','macOS','Android','iOS','HarmonyOS','Web'])}
        </div>
      </div>
      <img src="data:image/png;base64,{shot64}" style="position:absolute;left:700px;top:90px;width:1000px;border-radius:16px;border:1px solid #2b3a63;box-shadow:0 40px 90px rgba(0,0,0,.6)">
      <img src="data:image/png;base64,{phone64}" style="position:absolute;left:1360px;top:250px;width:210px;border-radius:28px;border:6px solid #1b2440;box-shadow:0 30px 70px rgba(0,0,0,.7)">
    </body></html>""")
    b.wait_for_timeout(400)
    b.screenshot(path=os.path.join(ROOT, "docs", "images", "banner.png"))
    print("saved banner")
    browser.close()

httpd.shutdown()
if errors:
    print("ERRORS:\n" + "\n".join(errors))
    sys.exit(1)
print("done")
