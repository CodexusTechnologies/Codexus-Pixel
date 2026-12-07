"""End to end smoke test of the editor engine. Run after `npm run build`."""
import http.server, os, socketserver, sys, threading
from functools import partial
from playwright.sync_api import sync_playwright

DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dist")
H = partial(http.server.SimpleHTTPRequestHandler, directory=DIST); H.func.log_message = lambda *a: None
srv = socketserver.TCPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html"
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1400, "height": 900})
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL); pg.click(".preset[data-p='square']")
    pg.wait_for_function("window.codexusPixel.doc")
    px = lambda: pg.evaluate("""() => { const d = window.codexusPixel.doc; const c = d.composite(); return Array.from(c.getContext('2d').getImageData(540,540,1,1).data); }""")
    assert px() == [255, 255, 255, 255], px()
    # Brush stroke across the center
    box = pg.locator(".view-canvas").bounding_box(); cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pg.keyboard.press("b"); pg.mouse.move(cx - 60, cy); pg.mouse.down(); pg.mouse.move(cx + 60, cy, steps=10); pg.mouse.up()
    assert px()[:3] != [255, 255, 255], "brush did not paint"
    pg.keyboard.press("Control+z"); assert px() == [255, 255, 255, 255], "undo failed"
    pg.keyboard.press("Control+Shift+z"); assert px()[:3] != [255, 255, 255], "redo failed"
    # Paint bucket fills white area with primary
    pg.keyboard.press("g")
    v = pg.evaluate("() => { const v = window.codexusPixel.view; return [v.panX + 20 * v.zoom, v.panY + 20 * v.zoom]; }")
    pg.mouse.click(box["x"] + v[0], box["y"] + v[1])
    corner = pg.evaluate("() => Array.from(window.codexusPixel.doc.composite().getContext('2d').getImageData(5,5,1,1).data)")
    assert corner[:3] == [47, 107, 255], corner
    # Layers, adjustment, rotate, resize
    r = pg.evaluate("""async () => {
      const app = window.codexusPixel; const d = app.doc;
      d.addLayer('t'); app.commit('L'); d.duplicateLayer(); app.commit('D');
      const n1 = d.layers.length; d.mergeDown(); app.commit('M'); d.active = 0;
      return [n1, d.layers.length];
    }""")
    assert r == [3, 2], r
    pg.click(".menu-title:text-is('Image')"); pg.click(".menu-item:has-text('Rotate 90° Clockwise')")
    pg.click(".menu-title:text-is('Adjust')"); pg.click(".menu-item:has-text('Brightness and Contrast')"); pg.click("[data-ok]")
    pg.click(".menu-title:text-is('Filter')"); pg.click(".menu-item:has-text('Gaussian Blur')"); pg.click("[data-ok]")
    pg.click("[data-look='noir']")
    gray = pg.evaluate("() => Array.from(window.codexusPixel.doc.composite().getContext('2d').getImageData(5,5,1,1).data)")
    assert gray[0] == gray[1] == gray[2], gray
    hist = pg.evaluate("() => window.codexusPixel.history.stack.length")
    assert hist > 6, hist
    b.close()
srv.shutdown()
if errors: print("\n".join(errors)); sys.exit(1)
print("smoke test passed")
