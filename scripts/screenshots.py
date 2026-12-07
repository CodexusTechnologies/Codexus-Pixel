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

    menu(page, "Adjust", "Hue and Saturation")
    page.wait_for_selector(".modal")
    page.fill("[data-for='f_hue']", "-25")
    page.dispatch_event("[data-for='f_hue']", "input")
    page.fill("[data-for='f_saturation']", "35")
    page.dispatch_event("[data-for='f_saturation']", "input")
    page.wait_for_timeout(700)
    shot(page, "04-adjustments")
    page.click("[data-ok]")

    # Text and shapes on their own layers.
    page.evaluate("""() => {
      const app = window.codexusPixel;
      app.setPrimary('#ffffff');
      const d = app.doc;
      const l = d.addLayer('Title');
      const x = l.ctx;
      x.font = '800 120px Inter, Arial, sans-serif';
      x.textAlign = 'center';
      x.fillStyle = '#ffffff';
      x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 24;
      x.fillText('GOLDEN HOUR', d.width / 2, 260);
      x.shadowColor = 'transparent';
      x.font = '500 46px Inter, Arial, sans-serif';
      x.fillText('Edited in Codexus Pixel', d.width / 2, 330);
      const s = d.addLayer('Frame');
      s.ctx.strokeStyle = 'rgba(255,255,255,.85)'; s.ctx.lineWidth = 10;
      s.ctx.strokeRect(60, 60, d.width - 120, d.height - 120);
      s.opacity = 0.8;
      app.commit('Text and Frame');
      app.emit('layers');
    }""")
    page.click(".tool[data-tool='shape']")
    shot(page, "05-layers")

    page.click(".tool[data-tool='crop']")
    box = page.locator(".view-canvas").bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.28, box["y"] + box["height"] * 0.2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.66, box["y"] + box["height"] * 0.78, steps=12)
    page.mouse.up()
    shot(page, "06-crop")
    page.keyboard.press("Escape")

    menu(page, "Filter", "Tilt Shift")
    page.wait_for_selector(".modal")
    page.wait_for_timeout(1500)
    shot(page, "07-filters")
    page.click("[data-cancel]")

    page.click(".menu-title:text-is('Filter')")
    shot(page, "08-menu")
    page.keyboard.press("Escape")
    page.mouse.click(5, 300)

    page.click("#btn-export")
    page.wait_for_selector(".modal")
    shot(page, "09-export")
    page.click("[data-cancel]")

    # Phone layout
    m = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    mp = m.new_page()
    mp.on("pageerror", lambda e: errors.append(str(e)))
    open_sample(mp)
    shot(mp, "10-mobile-editor")
    mp.click("#btn-panels")
    mp.wait_for_timeout(600)
    shot(mp, "11-mobile-panels")
    # README banner built from the real editor screenshot.
    import base64
    def b64(path):
        with open(path, "rb") as f:
            return base64.b64encode(f.read()).decode()
    icon64 = b64(os.path.join(DIST, "icons", "icon-512.png"))
    shot64 = b64(os.path.join(OUT, "05-layers.png"))
    phone64 = b64(os.path.join(OUT, "11-mobile-panels.png"))
    b = browser.new_page(viewport={"width": 1600, "height": 760})
    b.set_content(f"""<html><body style="margin:0;width:1600px;height:760px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,sans-serif;
      background:radial-gradient(900px 500px at 15% 10%,rgba(63,208,255,.22),transparent 60%),radial-gradient(900px 600px at 95% 100%,rgba(47,107,255,.35),transparent 60%),#0b1020;color:#fff;position:relative">
      <div style="position:absolute;left:80px;top:150px;width:560px">
        <img src="data:image/png;base64,{icon64}" style="width:132px;height:132px;filter:drop-shadow(0 14px 40px rgba(47,107,255,.55))">
        <div style="font-size:74px;font-weight:800;letter-spacing:-2px;margin-top:22px">Codexus <span style="background:linear-gradient(135deg,#3fd0ff,#2f6bff);-webkit-background-clip:text;color:transparent">Pixel</span></div>
        <div style="font-size:28px;color:#b8c3e0;margin-top:14px;line-height:1.35">Professional photo editing and design.<br>One creative studio for every device.</div>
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
