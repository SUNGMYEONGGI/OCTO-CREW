// Rich content in chat: markdown with KaTeX math, Mermaid diagrams, the
// full-screen file viewer and voice memo audio helpers.
import { marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Chart, Message } from '../shared/types';
import { sandboxHtml } from '../shared/viewer';
import { getLocale, t } from './i18n';
import { h, fill, icon, openModal, closeModal } from './ui';

type MathToken = Tokens.Generic & { text: string; display?: boolean };

// ---------- markdown + math ----------

const tex = (text: string, displayMode: boolean): string => katex.renderToString(text, { throwOnError: false, displayMode });
marked.use({
  gfm: true,
  breaks: true,
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start: (src: string) => src.match(/^\$\$/m)?.index,
      tokenizer(src: string) {
        const m = /^\$\$\s*([\s\S]+?)\s*\$\$(?:\n|$)/.exec(src);
        if (m) return { type: 'mathBlock', raw: m[0], text: m[1] };
      },
      renderer: (t: Tokens.Generic) => `<div class="math-block">${tex((t as MathToken).text, true)}</div>`,
    },
    {
      name: 'math',
      level: 'inline',
      start: (src: string) => { const i = src.indexOf('$'); return i < 0 ? undefined : i; },
      // $x$ but not prices like "$5 and $10": no space inside the dollars, no digit after.
      tokenizer(src: string) {
        const m = /^\$\$([^$]+?)\$\$/.exec(src) || /^\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/.exec(src);
        if (m) return { type: 'math', raw: m[0], text: m[1], display: m[0].startsWith('$$') };
      },
      renderer: (t: Tokens.Generic) => tex((t as MathToken).text, Boolean((t as MathToken).display)),
    },
  ],
});
DOMPurify.addHook('afterSanitizeAttributes', (node: Element) => { if (node.tagName === 'A') node.setAttribute('target', '_blank'); });
export const md = (text: string | undefined): string => DOMPurify.sanitize(marked.parse(text || '', { async: false }));

// ---------- mermaid ----------

let mermaidLib: Promise<typeof import('mermaid').default> | undefined;
const MAX_DIAGRAMS = 64;
let diagramSeq = 0;
const diagrams = new Map<string, string | null>(); // source -> svg markup (null when it doesn't parse)
const dark = () => document.documentElement.dataset.theme === 'dark'
  || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

async function drawMermaid(src: string): Promise<string | null> {
  const key = `${dark()}\n${src}`;
  if (diagrams.has(key)) return diagrams.get(key) ?? null;
  mermaidLib ||= import('mermaid').then((m) => m.default); // large: its own chunk, loaded on first diagram
  const mermaid = await mermaidLib;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark() ? 'dark' : 'default', fontFamily: 'inherit' });
  let svg: string | null = null;
  try {
    svg = (await mermaid.render(`mmd${++diagramSeq}`, src)).svg;
  } catch {}
  if (diagrams.size >= MAX_DIAGRAMS) diagrams.delete(diagrams.keys().next().value!);
  diagrams.set(key, svg);
  return svg;
}

// Swaps ```mermaid code blocks under root for the drawn diagram.
export function renderDiagrams(root: ParentNode): void {
  for (const code of root.querySelectorAll('pre > code.language-mermaid')) {
    const pre = code.parentElement;
    if (!pre) continue;
    const src = code.textContent || '';
    const put = (svg: string | null | undefined) => {
      if (!svg || !pre.parentNode) return;
      pre.replaceWith(h('div', { class: 'diagram', title: t('viewer.openDiagram'), html: svg, onclick: () => openViewer({ kind: 'svg', name: t('viewer.diagram'), svg }) }));
    };
    const key = `${dark()}\n${src}`;
    if (diagrams.has(key)) put(diagrams.get(key));
    else drawMermaid(src).then(put);
  }
}

// ---------- full-screen viewer ----------

export function parseCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// file: { kind: image|svg|markdown|table|sheets|pdf|text|html|other, name, dataUrl?, svg?, text?, ext?, url?, sheets? }
// openExternal: opens it in the default app (shown when given).
export interface ViewerFile {
  kind: string;
  name: string;
  dataUrl?: string;
  svg?: string;
  text?: string;
  ext?: string;
  url?: string;
  chart?: Chart;
  sheets?: { name: string; rows: string[][] }[];
}

const grid = ([head = [], ...all]: string[][]): HTMLElement => {
  // ponytail: first 2000 rows x 200 columns; page the table if people need bigger sheets.
  const rows = all.slice(0, 2000);
  const width = Math.min(200, Math.max(head.length, ...rows.map((r) => r.length)));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  return h('div', { class: 'viewer-table' }, h('table', {},
    h('thead', {}, h('tr', {}, pad(head).map((c) => h('th', {}, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, pad(r).map((c) => h('td', {}, c)))))));
};

// One tab per worksheet.
function sheetsView(sheets: NonNullable<ViewerFile['sheets']>): HTMLElement {
  if (!sheets.length) return h('div', { class: 'viewer-none muted' }, icon('file', 34), t('viewer.noSheets'));
  const view = h('div', { class: 'viewer-sheets' });
  const show = (i: number): void => void fill(view,
    sheets.length > 1 ? h('div', { class: 'sheet-tabs row' }, sheets.map((sh, j) => h('button', { class: `btn ${j === i ? 'soft' : 'ghost'}`, onclick: () => show(j) }, sh.name))) : null,
    grid(sheets[i].rows));
  show(0);
  return view;
}

type ChartMode = 'bar' | 'line' | 'table';
const chartModes = new WeakMap<Chart, ChartMode>();
const chartFrames = new WeakMap<HTMLIFrameElement, () => void>();

export function refreshChartThemes(): void {
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('.chart-view iframe')) {
    chartFrames.get(frame)?.();
  }
}

// No document HTML or scripts. Interactions live in the parent, labels are text nodes.
function chartDocument(chart: Chart, mode: ChartMode) {
  const escape = (s: string) => h('span', {}, s).innerHTML;
  const values = chart.points.map(p => Number(p.value));
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const position = (v: number) => (v - low) / (high - low || 1);
  const zero = position(0);
  const rows = chart.points.map(({ label }, i) => {
    const x = position(values[i]);
    const bar = mode === 'bar' ? `<td class="scale"><div class="axis" style="left:${zero * 100}%"></div>
      <div class="bar" style="left:${Math.min(x, zero) * 100}%;width:${Math.abs(x - zero) * 100}%;background:${x < zero ? '#dc7644' : '#4285e5'}"></div></td>` : '';
    return `<tr><th scope="row">${escape(label)}</th>${bar}<td>${values[i]}</td></tr>`;
  });
  let body = `<table><tbody>${rows.join('')}</tbody></table>`;
  if (mode === 'line') {
    const width = Math.max(320, values.length * 90);
    const y = (value: number) => 174 - position(value) * 146;
    const coords = values.map((v, i) => [width * (i + 0.5) / values.length, y(v)]);
    body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 216" style="min-width:${width}px" role="img">
      <title>${escape(chart.title)}</title><path d="M0 ${y(0)}H${width}" stroke="currentColor" opacity=".24"/>
      <polyline points="${coords.join(' ')}" fill="none" stroke="#4285e5" stroke-width="2.5"/>
      ${coords.map(([x, yy], i) => {
        const label = Array.from(chart.points[i].label);
        const value = String(values[i]).length > 10 ? values[i].toExponential(3) : values[i];
        return `<g><title>${escape(chart.points[i].label)} · ${values[i]}</title><circle cx="${x}" cy="${yy}" r="4" fill="#4285e5"/>
          <text x="${x}" y="${yy - 11}">${value}</text>
          <text x="${x}" y="204">${escape(label.length > 6 ? label.slice(0, 5).join('') + '…' : label.join(''))}</text></g>`;
      }).join('')}</svg>`;
  }
  return `<!doctype html><html lang="${getLocale()}"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>
      :root{color-scheme:${dark() ? 'dark' : 'light'}}
      body{margin:0;font:14px system-ui;color:CanvasText;font-variant-numeric:tabular-nums}
      table{width:100%;border-spacing:0} th,td{padding:10px 6px;border-bottom:1px solid #8883}
      th{text-align:left;overflow-wrap:anywhere;font-weight:500}td{text-align:right}
      .scale{position:relative;width:50%}.axis,.bar{position:absolute;top:26%;bottom:26%;border-radius:3px}
      .axis{background:#8886;width:1px;top:0;bottom:0}
      svg{width:100%;height:100vh;display:block}text{fill:currentColor;text-anchor:middle;font-size:12px}
    </style><body>${body}</body></html>`;
}

export function chartView(chart: Chart, inline = true): HTMLElement {
  const frame = h('iframe', { sandbox: '', title: chart.title, loading: inline ? 'lazy' : 'eager' });
  const modes: ChartMode[] = ['bar', 'line', 'table'];
  const choose = (mode: ChartMode) => {
    chartModes.set(chart, mode);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(modes[i] === mode)));
    frame.srcdoc = chartDocument(chart, mode);
  };
  chartFrames.set(frame, () => choose(chartModes.get(chart) ?? 'bar'));
  const buttons = modes.map(mode => h('button', { class: 'btn ghost', onclick: () => choose(mode) }, t(`chart.${mode}`)));
  choose(chartModes.get(chart) ?? 'bar');
  return h('div', { class: inline ? 'card chart-view' : 'chart-view' },
    h('div', { class: 'row' }, inline ? h('strong', { class: 'grow' }, chart.title) : null, buttons,
      inline && h('button', { class: 'btn soft', onclick: () => openViewer({ kind: 'chart', name: chart.title, chart }) }, t('chart.expand'))),
    frame);
}

export function openViewer(file: ViewerFile, openExternal: (() => void) | null = null): void {
  let body: HTMLElement;
  if (file.kind === 'image') body = h('img', { class: 'viewer-img', src: file.dataUrl, alt: file.name });
  else if (file.kind === 'svg') body = h('div', { class: 'viewer-svg', html: DOMPurify.sanitize(file.svg || '', { USE_PROFILES: { svg: true, svgFilters: true } }) });
  else if (file.kind === 'markdown') body = h('div', { class: 'viewer-doc msg bot', html: md(file.text) });
  else if (file.kind === 'html' && file.text != null) body = h('iframe', { class: 'viewer-frame', sandbox: '', srcdoc: sandboxHtml(file.text) });
  else if (file.kind === 'pdf') body = h('iframe', { class: 'viewer-frame', src: file.url }); // no sandbox: it would block the PDF viewer
  else if (file.kind === 'table') body = grid(parseCsv(file.text || '', file.ext === '.tsv' ? '\t' : ','));
  else if (file.kind === 'chart' && file.chart) body = chartView(file.chart, false);
  else if (file.kind === 'sheets') body = sheetsView(file.sheets || []);
  else if (file.kind === 'text') body = h('pre', { class: 'viewer-text' }, file.text);
  else body = h('div', { class: 'viewer-none muted' }, icon('file', 34), t('viewer.noPreview'));
  if (body.classList.contains('viewer-doc')) renderDiagrams(body);
  openModal(h('div', { class: 'modal viewer' },
    h('div', { class: 'viewer-head row' },
      h('span', { class: 'grow ellipsis' }, file.chart?.title || file.name),
      openExternal ? h('button', { class: 'btn ghost', onclick: openExternal }, icon('external', 15), t('viewer.openDefault')) : null,
      h('button', { class: 'circle-btn', title: t('viewer.closeFull'), onclick: closeModal }, icon('close', 18))),
    h('div', { class: 'viewer-body' }, body)));
}

// ---------- voice memos ----------

export const blobToDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = r.onabort = () => reject(r.error || new Error(t('voice.readError')));
  r.readAsDataURL(blob);
});

// Recorded audio (webm/opus) -> 16 kHz mono 16-bit WAV data URL for transcription.
export async function toWav16k(blob: Blob): Promise<string> {
  const data = await blob.arrayBuffer();
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(data).finally(() => ctx.close());
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  return blobToDataUrl(new Blob([view], { type: 'audio/wav' }));
}

export const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

// A voice memo bubble with play/pause and progress. Cached per message so a
// re-render doesn't stop playback.
const voiceEls = new Map<string, HTMLElement>();
export function pruneVoiceBubbles(validIds: ReadonlySet<string>): void {
  for (const [id, el] of voiceEls) {
    if (validIds.has(id)) continue;
    el.querySelector('audio')?.pause();
    voiceEls.delete(id);
  }
}
export function voiceBubble(m: Message & { voice: NonNullable<Message['voice']> }): HTMLElement {
  const cached = voiceEls.get(m.id);
  if (cached) return cached;
  const audio = h('audio', { src: m.voice.dataUrl, preload: 'metadata' });
  const bar = h('i');
  const btn = h('button', { class: 'play', title: t('voice.playMemo'), onclick: () => (audio.paused ? audio.play() : audio.pause()) }, icon('play', 14));
  audio.onplay = () => fill(btn, icon('pause', 14));
  audio.onpause = () => fill(btn, icon('play', 14));
  audio.ontimeupdate = () => { bar.style.width = `${Math.min(100, (audio.currentTime / m.voice.duration) * 100)}%`; };
  const el = h('div', { class: 'msg user voice' },
    h('div', { class: 'voice-row' }, btn, h('span', { class: 'voice-track' }, bar), h('span', { class: 'small' }, clock(m.voice.duration)), audio),
    h('div', { class: 'voice-text' }, m.content));
  voiceEls.set(m.id, el);
  return el;
}
