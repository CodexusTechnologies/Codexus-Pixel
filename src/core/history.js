// Snapshot based undo and redo. Each entry stores full layer copies, which keeps
// every operation (including resize and crop) safely reversible.
import { Layer, cloneCanvas } from './doc.js';

export class History {
  constructor(app, limit = 40) {
    this.app = app;
    this.limit = limit;
    this.stack = [];
    this.index = -1;
  }

  snapshot(doc) {
    return {
      width: doc.width,
      height: doc.height,
      active: doc.active,
      selection: doc.selection ? doc.selection.clone() : null,
      layers: doc.layers.map((l) => ({
        id: l.id,
        name: l.name,
        visible: l.visible,
        opacity: l.opacity,
        blend: l.blend,
        maskOn: l.maskOn,
        fx: JSON.parse(JSON.stringify(l.fx)),
        text: l.text ? { ...l.text } : null,
        adjust: l.adjust ? JSON.parse(JSON.stringify(l.adjust)) : null,
        clip: l.clip,
        locked: l.locked,
        mask: l.mask ? cloneCanvas(l.mask) : null,
        canvas: cloneCanvas(l.canvas),
      })),
    };
  }

  reset(doc, label = 'Open') {
    this.stack = [{ label, state: this.snapshot(doc) }];
    this.index = 0;
    this.app.emit('history');
  }

  commit(label) {
    const doc = this.app.doc;
    if (!doc) return;
    this.stack.length = this.index + 1;
    this.stack.push({ label, state: this.snapshot(doc) });
    while (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    doc.dirty = true;
    this.app.emit('history');
  }

  restore(i) {
    const entry = this.stack[i];
    if (!entry) return;
    const s = entry.state;
    const doc = this.app.doc;
    // End any tool session in progress so no stale preview survives the restore.
    const tool = this.app.tool;
    if (tool && tool.abort) tool.abort();
    this.app.override = null;
    this.app.cropRect = null;
    const sameSize = doc.width === s.width && doc.height === s.height;
    doc.width = s.width;
    doc.height = s.height;
    // Keep the current selection across undo and redo, as long as the image size is unchanged.
    const keepSel = doc.selection && sameSize;
    doc.selection = keepSel ? doc.selection : (s.selection ? s.selection.clone() : null);
    doc.layers = s.layers.map((ls) => {
      const l = Layer.fromCanvas(ls.canvas, ls.name);
      l.id = ls.id;
      l.copyPropsFrom(ls);
      l.mask = ls.mask ? cloneCanvas(ls.mask) : null;
      return l;
    });
    doc.active = Math.min(s.active, doc.layers.length - 1);
    this.index = i;
    this.app.emit('history');
    this.app.emit('doc');
  }

  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.stack.length - 1; }
  undo() { if (this.canUndo) this.restore(this.index - 1); }
  redo() { if (this.canRedo) this.restore(this.index + 1); }
}
