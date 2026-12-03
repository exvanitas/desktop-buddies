/* The Markdown the repo's docs use, as HTML: headings with GitHub's anchors, paragraphs, lists (nested
   by indent), tables, fenced code, quotes and rules; inline code, bold, italics and links. Everything
   else is text: raw HTML in a doc is shown as written, never passed through, so a doc can't put a
   script or a style on the site. Links go through `link(href)`, which the build uses to send a doc's
   links to its page on the site, or to the file on GitHub. */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = s => String(s).replace(/[&<>"]/g, c => ESC[c]);

/* GitHub's heading anchors: lower case, punctuation dropped (but - and _), spaces to dashes. */
export function slug(text) {
  return text.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
}

/* Inline: code spans first, so nothing inside them is read; then links, bold and italics on escaped text. */
export function inline(text, link = h => h) {
  const out = [];
  let rest = text;
  const codeAt = /`+/;
  while (rest.length) {
    const m = codeAt.exec(rest);
    if (!m) { out.push(spans(rest, link)); break; }
    const close = rest.indexOf(m[0], m.index + m[0].length);
    if (close < 0) { out.push(spans(rest, link)); break; }
    out.push(spans(rest.slice(0, m.index), link));
    const code = rest.slice(m.index + m[0].length, close).replace(/^ (.*) $/, '$1');
    out.push(`<code>${esc(code)}</code>`);
    rest = rest.slice(close + m[0].length);
  }
  return out.join('');
}

const safeHref = h => !/^[a-z][a-z0-9+.-]*:/i.test(h) || /^(https?|mailto):/i.test(h);

function spans(text, link) {
  /* links, with the label read for emphasis; a link's href is never read for anything but where it goes */
  const parts = [];
  const re = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    parts.push(emph(esc(text.slice(last, m.index))));
    if (m[3]) parts.push(`<a href="${esc(link(m[3]))}">${esc(m[3])}</a>`);
    else if (m[0][0] === '!') parts.push(emph(esc(m[1]))); /* a picture in a doc shows its words */
    else if (!safeHref(m[2])) parts.push(emph(esc(m[1]))); /* a link to anything but the web or mail is just its words */
    else parts.push(`<a href="${esc(link(m[2]))}">${emph(esc(m[1]))}</a>`);
    last = m.index + m[0].length;
  }
  parts.push(emph(esc(text.slice(last))));
  return parts.join('');
}

const emph = s => s
  .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1<em>$2</em>')
  .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>');

const indentOf = line => line.match(/^ */)[0].length;
const ITEM = /^( *)([-*+]|\d+[.)]) +(.*)$/;
const FENCE = /^ *(```+|~~~+)\s*([\w-]*)\s*$/;
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const HEAD = /^(#{1,6}) +(.*?)(?: +#+)? *$/;
const ROW = /^ *\|.*\| *$/;
const DIVIDER = /^ *\|?( *:?-+:? *\|)+( *:?-+:? *)?\|? *$/;

/* Block structure. `opt.link` rewrites hrefs; `opt.heading(level, text, id)` sees each heading (the
   build makes the page's contents from them). Returns HTML. */
export function render(md, opt = {}) {
  const link = opt.link || (h => h);
  const lines = md.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const used = new Map();
  const anchor = text => {
    const base = slug(text) || 'section';
    const n = used.get(base) || 0; used.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  return blocks(lines, 0, lines.length);

  function blocks(ls, from, to) {
    const out = [];
    let i = from;
    while (i < to) {
      const line = ls[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = FENCE.exec(line))) {
        const close = m[1];
        let j = i + 1; const body = [];
        while (j < to && !(ls[j].trim().startsWith(close[0].repeat(close.length)) && ls[j].trim().replace(/[`~]/g, '') === '')) body.push(ls[j++]);
        out.push(`<pre><code${m[2] ? ` class="language-${esc(m[2])}"` : ''}>${esc(body.join('\n'))}</code></pre>`);
        i = j + 1; continue;
      }
      if ((m = HEAD.exec(line))) {
        const level = m[1].length, text = m[2], id = anchor(text);
        opt.heading?.(level, text, id);
        out.push(`<h${level} id="${esc(id)}">${inline(text, link)}</h${level}>`);
        i++; continue;
      }
      if (RULE.test(line)) { out.push('<hr>'); i++; continue; }
      if (ROW.test(line) && i + 1 < to && DIVIDER.test(ls[i + 1])) {
        const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
        const head = cells(line);
        const align = cells(ls[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
        const td = (tag, c, k) => `<${tag}${align[k] ? ` class="${align[k]}"` : ''}>${inline(c, link)}</${tag}>`;
        let j = i + 2; const rows = [];
        while (j < to && ROW.test(ls[j])) rows.push(cells(ls[j++]));
        out.push(`<div class="table"><table><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => td('td', r[k] ?? '', k)).join('')}</tr>`).join('')}</tbody></table></div>`);
        i = j; continue;
      }
      if (/^ {0,3}>/.test(line)) {
        let j = i; const body = [];
        while (j < to && ls[j].trim() && /^ {0,3}>/.test(ls[j])) body.push(ls[j++].replace(/^ {0,3}> ?/, ''));
        out.push(`<blockquote>${render(body.join('\n'), opt)}</blockquote>`);
        i = j; continue;
      }
      if ((m = ITEM.exec(line))) { i = list(ls, i, to, out); continue; }
      /* a paragraph: up to a blank line or the start of another block */
      let j = i; const body = [];
      while (j < to && ls[j].trim() && !(j > i && (FENCE.test(ls[j]) || HEAD.test(ls[j]) || ITEM.test(ls[j]) || /^ {0,3}>/.test(ls[j]) || RULE.test(ls[j])))) body.push(ls[j++].trim());
      out.push(`<p>${inline(body.join('\n'), link)}</p>`);
      i = j;
    }
    return out.join('\n');
  }

  /* A list from line i: its items at this indent, each with the lines indented under it, which may
     hold a nested list. Returns the line after it. */
  function list(ls, i, to, out) {
    const first = ITEM.exec(ls[i]);
    const indent = first[1].length, ordered = /\d/.test(first[2]);
    const items = [];
    let j = i;
    while (j < to) {
      const m = ITEM.exec(ls[j]);
      if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
      const body = [m[3]];
      const start = ordered ? parseInt(m[2], 10) : null;
      j++;
      while (j < to) {
        const l = ls[j];
        if (!l.trim()) {
          /* a blank line ends the item unless the next line is indented under it */
          if (j + 1 < to && ls[j + 1].trim() && indentOf(ls[j + 1]) > indent) { body.push(''); j++; continue; }
          break;
        }
        const im = ITEM.exec(l);
        if (im && im[1].length <= indent) break;
        if (!im && indentOf(l) <= indent && (FENCE.test(l) || HEAD.test(l) || RULE.test(l))) break;
        body.push(l.slice(Math.min(indentOf(l), indent + 2)));
        j++;
      }
      items.push({ body, start });
    }
    const html = items.map(({ body }) => {
      const nested = body.findIndex((l, k) => k > 0 && (ITEM.test(l) || !l.trim()));
      if (nested < 0) return `<li>${inline(body.join('\n').trim(), link)}</li>`;
      const head = body.slice(0, nested).join('\n').trim();
      return `<li>${inline(head, link)}\n${blocks(body.slice(nested), 0, body.length - nested)}</li>`;
    }).join('\n');
    const start = items[0].start;
    out.push(ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>\n${html}\n</ol>` : `<ul>\n${html}\n</ul>`);
    return j;
  }
}

/* A doc's first heading, which the site uses for its title. */
export const titleOf = md => (md.match(/^# +(.*)$/m) || [])[1]?.trim() || '';
