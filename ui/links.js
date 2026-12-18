// Plain URLs in the text (OSC 8 hyperlinks go through renderer.js's linkHandler). Replaces addon-web-links,
// which only joins rows xterm marked isWrapped: tmux and editors break long lines with cursor moves, so a URL
// wrapped there opened only its first row. Like auto-detect, inside each pane (paneRegions) a row whose text
// reaches the pane's last column is taken to continue on the next row.
// ponytail: a URL ending exactly at the edge picks up the next row's leading text, if it has no space.
const URL_RE = /(https?|HTTPS?):[/]{2}[^\s"'!*(){}|\\\^<>`]*[^\s"':,.!?{}|\\\^~\[\]`()<>]/g;
const LINK_ROWS = 32; // how far a line is followed up and down

// Links on buffer row by (0-based), one per pane: [{ uri, xa, xb }] with xa..xb the columns on that row.
function urlLinks(by) {
  const b = term.buffer.active, out = [];
  const vy = b.viewportY;
  for (const { xa, xb, ya, yb } of paneRegions()) {
    if (by < vy + ya || by >= vy + yb) continue;
    const top = ya ? vy + ya : 0, bottom = yb < term.rows ? vy + yb - 1 : Infinity; // a pane above or below is another text
    const row = (y) => { const l = b.getLine(y); return l && rowCells(l, xa, xb); };
    const fills = (r) => { const n = r.text.trimEnd().length; return n > 0 && r.col[n - 1] + r.wid[n - 1] >= xb - 1; };
    const joins = (y) => { const p = row(y - 1); return !!p && (fills(p) || (xa === 0 && xb === term.cols && !!b.getLine(y)?.isWrapped)); };
    let y0 = by, y1 = by;
    while (y0 > top && by - y0 < LINK_ROWS && joins(y0)) y0--;
    while (y1 < bottom && y1 - by < LINK_ROWS && b.getLine(y1 + 1) && joins(y1 + 1)) y1++;
    let text = '', at = 0, here = null; // at: where row by starts in text
    for (let y = y0; y <= y1; y++) {
      const r = row(y);
      if (y === by) { at = text.length; here = r; }
      text += y < y1 && fills(r) ? r.text.trimEnd() : r.text; // a blank left before the pane edge isn't in the line
    }
    if (!here) continue;
    const end = at + here.text.trimEnd().length;
    for (const m of text.matchAll(URL_RE)) {
      const s = Math.max(m.index, at), e = Math.min(m.index + m[0].length, end);
      if (s < e) out.push({ uri: m[0], xa: here.col[s - at], xb: here.col[e - 1 - at] + here.wid[e - 1 - at] });
    }
  }
  return out;
}

term.registerLinkProvider({
  provideLinks(y, done) { // y: 1-based buffer row
    done(urlLinks(y - 1).map((l) => ({
      text: l.uri,
      range: { start: { x: l.xa + 1, y }, end: { x: l.xb, y } },
      activate: links.activate,
      hover: (e) => links.hover(e, l.uri),
      leave: links.leave,
    })));
  },
});
