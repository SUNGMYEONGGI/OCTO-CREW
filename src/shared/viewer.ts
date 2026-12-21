const HTML_CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; media-src data:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">';

// Inject an offline CSP into workspace HTML previews rendered inside a srcdoc sandbox.
export function sandboxHtml(raw: string): string {
  const head = /<head\b[^>]*>/i.exec(raw);
  if (head) return raw.slice(0, head.index + head[0].length) + HTML_CSP + raw.slice(head.index + head[0].length);
  const doctype = /<!doctype\b[^>]*>/i.exec(raw);
  if (doctype) return raw.slice(0, doctype.index + doctype[0].length) + HTML_CSP + raw.slice(doctype.index + doctype[0].length);
  return HTML_CSP + raw;
}
