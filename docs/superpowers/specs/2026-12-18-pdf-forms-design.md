# Fillable PDF forms in the PDF pane: design (approved 2026-12-18)

**Why:** fill in AcroForm PDFs (e.g. a credit application: text fields, a multi-line address, a dropdown)
in the `mathterm-pdf` pane instead of opening Preview.

**Approaches:**
- pdf.js's own form layer (picked): the vendored pdf.js 6 already renders AcroForm widgets as HTML
  inputs/selects, keeps values in `doc.annotationStorage`, and serializes them with `doc.saveDocument()`.
  No new dependency.
- Prompting for each field in `bin/mathterm-pdf` (qpdf/Python to fill): new deps, not typing in the PDF. Rejected.
- `open -a Preview`: leaves the pane. Rejected.

**Design:**
- Rendering: `PDFViewer` with forms enabled (`annotationMode: ENABLE_FORMS`), annotation layer visible.
- Clicks: `.pdf-view` stays `pointer-events: none`; only form widgets (`.annotationLayer` inputs, textareas,
  selects, checkboxes) get `pointer-events: auto`. Clicks elsewhere still reach the terminal/tmux.
- Focus: clicking a field focuses it (keys go to it, not the pty), like the find box. Esc in a field, or a
  click on the terminal, returns focus to the terminal.
- Save: Cmd-S (from a focused field, or with the terminal cursor in the PDF's rectangle) calls
  `doc.saveDocument()` and sends the bytes to a new Rust command `pdf_write(id, data)`, which writes only to
  the registered path (same `registered()` check), atomically (temp file in the same directory + rename).
  Flash "saved <name>" or the error. Nothing modified → nothing written.
- Reload: after a save, record the new mtime so the poll doesn't treat it as an outside change (the save is
  already what's shown). While there are unsaved edits (`annotationStorage` modified), an outside change
  does not reload; flash once that the file changed and edits are unsaved.
- Not now: auto-save, save-as/copy, signature fields, pdf.js annotation editing (ink/highlight), JS actions
  (`enableScripting` stays off).
