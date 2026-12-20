/**
 * Rendu Markdown minimal et sûr pour la documentation embarquée (ex.
 * Doc/brother-ql800-windows.md) : titres (avec ancres façon GitHub),
 * paragraphes, listes, tableaux, citations, blocs de code, séparateurs,
 * et en ligne `code`, **gras**, *italique*, liens et <kbd>.
 *
 * Tout le texte est échappé : seul <kbd> est conservé comme HTML. Liens :
 * http(s) → nouvel onglet ; #ancre → dans la page ; autres (chemins
 * relatifs du dépôt, javascript:…) → texte seul.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Ancre GitHub : minuscules, ponctuation retirée, espaces → tirets. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')
}

function renderLink(label: string, href: string): string {
  if (/^https?:\/\//i.test(href)) {
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
  }
  if (href.startsWith('#')) {
    return `<a href="#${escapeHtml(slugify(href.slice(1)))}">${label}</a>`
  }
  return label
}

/** Mise en forme en ligne d'un texte brut (échappé ici). */
export function renderInline(raw: string): string {
  // Le code en ligne est protégé du reste du formatage
  const codes: string[] = []
  let text = raw.replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(`<code>${escapeHtml(code)}</code>`)
    return `\uE000${codes.length - 1}\uE000`
  })
  // <kbd> : seul HTML autorisé, extrait avant l'échappement
  const kbds: string[] = []
  text = text.replace(/<kbd>([^<]{1,20})<\/kbd>/g, (_, key: string) => {
    kbds.push(`<kbd>${escapeHtml(key)}</kbd>`)
    return `\uE001${kbds.length - 1}\uE001`
  })
  // Liens automatiques <https://…>, extraits avant l'échappement
  const autolinks: string[] = []
  text = text.replace(/<(https?:\/\/[^\s>]+)>/g, (_, url: string) => {
    autolinks.push(renderLink(escapeHtml(url), url))
    return `\uE002${autolinks.length - 1}\uE002`
  })

  text = escapeHtml(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) =>
      renderLink(label, href.replace(/&amp;/g, '&')),
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>')

  return text
    .replace(/\uE002(\d+)\uE002/g, (_, i: string) => autolinks[Number(i)] ?? '')
    .replace(/\uE001(\d+)\uE001/g, (_, i: string) => kbds[Number(i)] ?? '')
    .replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[Number(i)] ?? '')
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())
}

const isTableSeparator = (line: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)

/** Convertit un document Markdown en HTML sûr. */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!

    // Bloc de code ```lang
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      const code: string[] = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) code.push(lines[i++]!)
      i++
      const lang = fence[1] ? ` class="language-${escapeHtml(fence[1])}"` : ''
      out.push(`<pre><code${lang}>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    if (!line.trim()) {
      i++
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1]!.length
      const text = heading[2]!.trim()
      out.push(`<h${level} id="${escapeHtml(slugify(text))}">${renderInline(text)}</h${level}>`)
      i++
      continue
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push('<hr>')
      i++
      continue
    }

    // Tableau : ligne d'en-tête + séparateur
    if (line.trim().startsWith('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim().startsWith('|')) rows.push(splitRow(lines[i++]!))
      out.push(
        '<div class="table-wrap"><table><thead><tr>' +
          head.map((cell) => `<th>${renderInline(cell)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows
            .map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`)
            .join('') +
          '</tbody></table></div>',
      )
      continue
    }

    // Citation
    if (line.startsWith('>')) {
      const quote: string[] = []
      while (i < lines.length && lines[i]!.startsWith('>')) {
        quote.push(lines[i++]!.replace(/^>\s?/, ''))
      }
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`)
      continue
    }

    // Listes (à puces ou numérotées), lignes de continuation indentées
    const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+/)
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]!)
      const items: string[] = []
      while (i < lines.length) {
        const current = lines[i]!
        const item = current.match(/^\s*([-*]|\d+\.)\s+(.*)$/)
        if (item && /\d/.test(item[1]!) === ordered) {
          items.push(item[2]!)
          i++
        } else if (current.trim() && /^\s{2,}\S/.test(current) && items.length) {
          items[items.length - 1] += ` ${current.trim()}`
          i++
        } else {
          break
        }
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(`<${tag}>${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</${tag}>`)
      continue
    }

    // Paragraphe : jusqu'à une ligne vide ou un autre bloc
    const paragraph: string[] = []
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^(#{1,6}\s|```|>|\s*([-*]|\d+\.)\s)/.test(lines[i]!) &&
      !(lines[i]!.trim().startsWith('|') && isTableSeparator(lines[i + 1] ?? ''))
    ) {
      paragraph.push(lines[i++]!.trim())
    }
    out.push(`<p>${renderInline(paragraph.join(' '))}</p>`)
  }

  return out.join('\n')
}
