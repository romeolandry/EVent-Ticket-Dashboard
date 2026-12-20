import { describe, it, expect } from 'vitest'
import guide from '../../../Doc/brother-ql800-windows.md?raw'
import { renderInline, renderMarkdown, slugify } from '@/services/markdown'

describe('services/markdown — sécurité', () => {
  it('échappe le HTML brut (pas d’injection de script)', () => {
    const html = renderMarkdown('Hello <script>alert(1)</script> <img src=x onerror=alert(1)>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;')
  })

  it('n’autorise que <kbd> comme HTML', () => {
    expect(renderInline('Press <kbd>Win</kbd>+<kbd>R</kbd>')).toBe(
      'Press <kbd>Win</kbd>+<kbd>R</kbd>',
    )
    expect(renderInline('<kbd onclick="x">A</kbd>')).not.toContain('<kbd onclick')
  })

  it('liens : http(s) en nouvel onglet, ancres internes, le reste en texte', () => {
    expect(renderInline('[driver](https://www.brother.de/support/ql800/downloads)')).toBe(
      '<a href="https://www.brother.de/support/ql800/downloads" target="_blank" rel="noopener noreferrer">driver</a>',
    )
    expect(renderInline('[Label size](#5-label-size)')).toBe('<a href="#5-label-size">Label size</a>')
    expect(renderInline('[README](../README.md)')).toBe('README')
    expect(renderInline('[x](javascript:alert(1))')).not.toContain('href')
  })

  it('liens automatiques <https://…>', () => {
    expect(renderInline('<https://nodejs.org/>')).toBe(
      '<a href="https://nodejs.org/" target="_blank" rel="noopener noreferrer">https://nodejs.org/</a>',
    )
  })
})

describe('services/markdown — blocs', () => {
  it('titres avec ancres façon GitHub', () => {
    expect(slugify('5. Label size')).toBe('5-label-size')
    expect(renderMarkdown('## 5. Label size')).toBe(
      '<h2 id="5-label-size">5. Label size</h2>',
    )
  })

  it('code en ligne, gras et italique', () => {
    expect(renderInline('Run `npm run print-agent` **now**, *please*')).toBe(
      'Run <code>npm run print-agent</code> <strong>now</strong>, <em>please</em>',
    )
    // le contenu du code n'est pas reformaté et reste échappé
    expect(renderInline('`a **b** <c>`')).toBe('<code>a **b** &lt;c&gt;</code>')
  })

  it('bloc de code échappé avec langage', () => {
    expect(renderMarkdown('```powershell\nGet-Printer <x>\n```')).toBe(
      '<pre><code class="language-powershell">Get-Printer &lt;x&gt;</code></pre>',
    )
  })

  it('tableau avec en-tête', () => {
    const html = renderMarkdown('| A | B |\n|---|---|\n| 1 | `2` |')
    expect(html).toContain('<thead><tr><th>A</th><th>B</th></tr></thead>')
    expect(html).toContain('<tr><td>1</td><td><code>2</code></td></tr>')
  })

  it('listes à puces et numérotées, avec lignes de continuation', () => {
    expect(renderMarkdown('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>')
    expect(renderMarkdown('1. first\n   continued\n2. second')).toBe(
      '<ol><li>first continued</li><li>second</li></ol>',
    )
  })

  it('citations et paragraphes', () => {
    expect(renderMarkdown('> note\n> suite')).toBe('<blockquote><p>note suite</p></blockquote>')
    expect(renderMarkdown('ligne 1\nligne 2\n\nautre')).toBe('<p>ligne 1 ligne 2</p>\n<p>autre</p>')
  })
})

describe('services/markdown — guide QL-800 du dépôt', () => {
  const html = renderMarkdown(guide)

  it('rend le guide complet avec le lien vers le pilote Brother', () => {
    expect(html).toContain('<h1 id="brother-ql-800-on-windows--installation-and-badge-printing">')
    expect(html).toContain('href="https://www.brother.de/support/ql800/downloads"')
    expect(html).toContain('<h2 id="1-install-the-brother-driver">')
    expect(html).toContain('<h2 id="5-label-size">')
  })

  it('les ancres internes du guide pointent vers des titres existants', () => {
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))
    const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
    expect(anchors.length).toBeGreaterThan(0)
    for (const anchor of anchors) expect(ids).toContain(anchor)
  })

  it('aucun lien relatif du dépôt n’est rendu comme lien cassé', () => {
    expect(html).not.toContain('href="../')
  })
})
