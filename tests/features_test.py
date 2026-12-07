"""Feature tests for Codexus Pixel 1.1. Run after `npm run build`."""
import http.server, os, socketserver, sys, threading
from functools import partial
from playwright.sync_api import sync_playwright

DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dist")
H = partial(http.server.SimpleHTTPRequestHandler, directory=DIST); H.func.log_message = lambda *a: None
H.func.extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".mjs": "text/javascript", ".js": "text/javascript"}
srv = socketserver.TCPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html"
errors = []
passed = []

def check(name, cond, detail=""):
    if not cond:
        print("FAIL", name, detail); errors.append(name)
    else:
        passed.append(name); print("ok  ", name)

with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1500, "height": 950})
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    pg.goto(URL + "?sample=1"); pg.wait_for_function("window.codexusPixel.doc"); pg.wait_for_timeout(800)
    box = pg.locator(".view-canvas").bounding_box()
    def scr(x, y):
        v = pg.evaluate("() => { const v = window.codexusPixel.view; return [v.panX, v.panY, v.zoom]; }")
        return box["x"] + v[0] + x * v[2], box["y"] + v[1] + y * v[2]
    px = lambda x, y: pg.evaluate(f"() => Array.from(window.codexusPixel.doc.composite().getContext('2d').getImageData({x},{y},1,1).data)")
    E = lambda js: pg.evaluate(js)

    # Text: click, type, finish, re edit
    pg.keyboard.press("t")
    pg.mouse.click(*scr(200, 200))
    pg.wait_for_selector(".text-editor")
    pg.keyboard.type("Hello Pixel")
    pg.wait_for_timeout(200)
    check("text live layer", E("() => window.codexusPixel.doc.layer.text.value") == "Hello Pixel")
    pg.keyboard.press("Escape")
    check("text editor closed", pg.locator(".text-editor").count() == 0)
    check("text committed", E("() => window.codexusPixel.history.stack.at(-1).label") == "Add Text")
    check("text pixels drawn", E("() => { const l = window.codexusPixel.doc.layer; const d = l.ctx.getImageData(0,0,l.canvas.width,l.canvas.height).data; let n=0; for (let i=3;i<d.length;i+=4) if (d[i]) n++; return n; }") > 500)
    pg.mouse.click(*scr(230, 230))
    pg.wait_for_selector(".text-editor")
    pg.keyboard.press("End"); pg.keyboard.type("!")
    pg.keyboard.press("Escape")
    check("text re edit", E("() => window.codexusPixel.doc.layer.text.value") == "Hello Pixel!")
    pg.select_option("[data-opt='font']", "Georgia")
    check("text option applies", E("() => window.codexusPixel.doc.layer.text.font") == "Georgia")

    pg.evaluate("() => document.activeElement.blur()")
    # Transform: scale the text layer with the corner handle
    pg.keyboard.press("q")
    pg.mouse.click(*scr(300, 600))  # starts transform (rotate drag from outside is a click)
    w0 = E("() => window.codexusPixel.tool.t ? window.codexusPixel.tool.t.w : 0")
    corners = E("() => window.codexusPixel.tool.corners().pts.map(p => [p.x, p.y])")
    pg.mouse.move(*scr(*corners[2])); pg.mouse.down(); pg.mouse.move(*scr(corners[2][0] + 100, corners[2][1] + 40), steps=5); pg.mouse.up()
    sx = E("() => window.codexusPixel.tool.t.sx")
    check("transform scales", sx > 1.05, sx)
    pg.keyboard.press("Enter")
    check("transform applied", E("() => window.codexusPixel.history.stack.at(-1).label") == "Free Transform")

    # Layer style
    E("() => { const a = window.codexusPixel; a.doc.layer.fx.shadow.on = true; a.doc.layer.fx.stroke.on = true; a.commit('Style'); }")
    check("layer style renders", E("() => !!window.codexusPixel.doc.composite()"))

    # Select background layer, lasso and wand
    E("() => { window.codexusPixel.doc.active = 0; window.codexusPixel.emit('layers'); }")
    pg.keyboard.press("l")
    pg.mouse.move(*scr(100, 100)); pg.mouse.down()
    for x, y in [(400, 100), (400, 400), (100, 400), (100, 110)]:
        pg.mouse.move(*scr(x, y), steps=8)
    pg.mouse.up()
    bnd = E("() => window.codexusPixel.doc.selection && window.codexusPixel.doc.selection.bounds")
    check("lasso selection", bnd and 280 < bnd["w"] < 320, bnd)
    pg.keyboard.press("Control+Shift+i")
    check("invert selection", E("() => window.codexusPixel.doc.selection.bounds.w") == E("() => window.codexusPixel.doc.width"))
    pg.keyboard.press("Control+d")
    pg.keyboard.press("w"); pg.mouse.click(*scr(50, 30))
    check("magic wand", E("() => !!window.codexusPixel.doc.selection"))
    # Adjustment limited to selection: pixel outside must not change
    outside = px(900, 1150)
    E("() => window.codexusPixel.doc.selection = null")
    pg.keyboard.press("m")
    pg.mouse.move(*scr(50, 50)); pg.mouse.down(); pg.mouse.move(*scr(300, 300), steps=5); pg.mouse.up()
    pg.keyboard.press("Control+i")
    check("selection limits edits", px(900, 1150) == outside and px(100, 100) != outside)
    pg.keyboard.press("Control+d")

    # Curves dialog
    pg.keyboard.press("Control+m"); pg.wait_for_selector("#cv-canvas")
    pg.select_option("#cv-preset", "contrast"); pg.click("[data-ok]")
    check("curves", E("() => window.codexusPixel.history.stack.at(-1).label") == "Curves")

    # Heal brush
    pg.keyboard.press("j")
    pg.mouse.move(*scr(800, 200)); pg.mouse.down(); pg.mouse.move(*scr(860, 210), steps=5); pg.mouse.up()
    pg.wait_for_timeout(300)
    check("spot healing", E("() => window.codexusPixel.history.stack.at(-1).label") == "Spot Healing")

    # Clone
    pg.keyboard.press("s")
    pg.keyboard.down("Alt"); pg.mouse.click(*scr(300, 300)); pg.keyboard.up("Alt")
    pg.mouse.move(*scr(1200, 300)); pg.mouse.down(); pg.mouse.move(*scr(1260, 330), steps=5); pg.mouse.up()
    check("clone stamp", E("() => window.codexusPixel.history.stack.at(-1).label") == "Clone Stamp")

    # Retouch and smudge
    pg.keyboard.press("o")
    pg.mouse.move(*scr(600, 600)); pg.mouse.down(); pg.mouse.move(*scr(700, 620), steps=5); pg.mouse.up()
    check("dodge", E("() => window.codexusPixel.history.stack.at(-1).label") == "Dodge")
    pg.keyboard.press("r")
    pg.mouse.move(*scr(600, 700)); pg.mouse.down(); pg.mouse.move(*scr(700, 720), steps=5); pg.mouse.up()
    check("smudge", E("() => window.codexusPixel.history.stack.at(-1).label") == "Smudge")

    # Content aware fill
    pg.keyboard.press("m")
    pg.mouse.move(*scr(1500, 300)); pg.mouse.down(); pg.mouse.move(*scr(1580, 380), steps=4); pg.mouse.up()
    pg.keyboard.press("Control+Shift+f"); pg.wait_for_timeout(1500)
    check("content aware fill", E("() => window.codexusPixel.history.stack.at(-1).label") == "Content Aware Fill")
    pg.keyboard.press("Control+d")

    # Layer mask with brush on mask
    E("() => { const a = window.codexusPixel; a.doc.active = 0; }")
    pg.click("[data-l='addMask']")
    check("mask added", E("() => !!window.codexusPixel.doc.layers[0].mask && window.codexusPixel.maskEdit"))
    pg.keyboard.press("e")
    pg.mouse.move(*scr(100, 900)); pg.mouse.down(); pg.mouse.move(*scr(300, 900), steps=6); pg.mouse.up()
    check("eraser hides on mask", E("() => window.codexusPixel.history.stack.at(-1).label") == "Eraser on Mask")
    check("mask makes transparent", px(200, 900)[3] < 50, px(200, 900))
    E("() => { window.codexusPixel.maskEdit = false; }")

    # AI remove background
    pg.click("[data-q='removeBackground']")
    pg.wait_for_function("window.codexusPixel.history.stack.at(-1).label === 'Remove Background'", timeout=60000)
    check("remove background", True)
    a = E("() => { const m = window.codexusPixel.doc.layer.mask; const d = m.getContext('2d').getImageData(0,0,m.width,m.height).data; let lo=0, hi=0; for (let i=3;i<d.length;i+=4){ if(d[i]<20) lo++; if(d[i]>235) hi++; } return [lo, hi]; }")
    check("subject mask has both regions", a[0] > 1000 and a[1] > 1000, a)

    # Project roundtrip with masks, fx and text
    E("() => { const a = window.codexusPixel; const l = a.doc.addLayer('T'); l.text = { font: 'Arial', size: 40, weight: '700', italic: false, align: 'left', value: 'Hi', x: 10, y: 10, color: '#fff', spacing: 0, lineHeight: 1.2 }; }")
    r = E("""async () => { const a = window.codexusPixel; const blob = a.io.projectBlob(a.doc);
      const doc = await a.io.readProject(new File([blob], 't.cxp'));
      return [doc.layers.length === a.doc.layers.length, doc.layers.some(l => l.mask), doc.layers.some(l => l.text), doc.layers.some(l => l.fx.shadow.on)]; }""")
    check("project roundtrip", all(r), r)
    size = E("async () => (await window.codexusPixel.io.canvasToPdf(window.codexusPixel.doc.composite())).size")
    check("pdf export", size > 10000, size)

    # Undo everything step by step works
    n = E("() => window.codexusPixel.history.stack.length")
    for _ in range(n): pg.keyboard.press("Control+z")
    check("undo to start", E("() => window.codexusPixel.history.index") == 0)
    b.close()
srv.shutdown()
print(f"{len(passed)} passed, {len(errors)} failed")
if errors: print("\n".join(errors)); sys.exit(1)
