'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import EmptyState from '@/components/ui/EmptyState'
import { Icons } from '@/components/ui/icons'
import { AGENT_GUIDE, type GuideChapter } from '@/lib/agent-guide-content'

// The agent guide as an in-app page. Which chapter is open lives in the address hash (#c6, or #c6-2 for
// its third topic), so the phone's back button returns to the list and "Chapter N" links in the text work.

interface Hit { chapter: GuideChapter; topic: number; title: string; text: string; inTitle: boolean }

function plain(html: string): string {
  return html
    // Inline tags join words ("<b>PIN</b>,"); block tags separate them.
    .replace(/<\/?(?:b|a|i|em|strong)\b[^>]*>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,:;)])/g, '$1')
    .trim()
}

/** Straight and curly apostrophes/quotes match each other, and case is ignored. */
function fold(s: string): string {
  return s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
}

const INDEX = AGENT_GUIDE.flatMap(chapter =>
  chapter.topics.map((t, topic) => {
    const title = plain(t.title)
    const text = plain(t.html)
    return { chapter, topic, title, text, hay: fold(`${chapter.title} ${title} ${text}`), titleHay: fold(`${chapter.title} ${title}`) }
  }),
)

const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Each searched word must start a word in the text, so "pin" finds PIN but not "tapping". */
function wordStarts(query: string): RegExp[] {
  return fold(query).split(/\s+/).filter(Boolean).map(w => new RegExp(`(?:^|[^a-z0-9₦])${escapeRe(w)}`))
}

function search(query: string): Hit[] {
  const res = wordStarts(query)
  if (!res.length) return []
  return INDEX
    .filter(e => res.every(re => re.test(e.hay)))
    .map(e => ({ chapter: e.chapter, topic: e.topic, title: e.title, text: e.text, inTitle: res.every(re => re.test(e.titleHay)) }))
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle))
}

/** A short piece of the topic around the first word searched for, with the searched words marked. */
function snippet(text: string, query: string): ReactNode {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const folded = fold(text)
  const first = words.length ? new RegExp(`(?:^|[^a-z0-9₦])(${escapeRe(words[0])})`).exec(folded) : null
  const at = first ? first.index + first[0].length - first[1].length : 0
  const start = Math.max(0, at - 40)
  let piece = text.slice(start, start + 140)
  if (start > 0) piece = '…' + piece.slice(piece.indexOf(' ') + 1)
  if (start + 140 < text.length) piece = piece.slice(0, piece.lastIndexOf(' ')) + '…'
  const escaped = words.map(w => escapeRe(w).replace(/'/g, "['’‘]"))
  if (!escaped.length) return piece
  // Mark only at the start of a word, matching how results are found.
  const re = new RegExp(`(?<![A-Za-z0-9₦])(${escaped.join('|')})`, 'gi')
  return piece.split(re).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))
}

function parseHash(): { chapter: number | null; topic: number | null } {
  const m = /^#c(\d+)(?:-(\d+))?$/.exec(window.location.hash)
  if (!m) return { chapter: null, topic: null }
  const chapter = Number(m[1])
  if (!AGENT_GUIDE.some(c => c.n === chapter)) return { chapter: null, topic: null }
  return { chapter, topic: m[2] !== undefined ? Number(m[2]) : null }
}

export default function AgentHelpPage() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<{ chapter: number | null; topic: number | null }>({ chapter: null, topic: null })

  useEffect(() => {
    const sync = () => {
      const next = parseHash()
      setOpen(next)
      setQuery('')
      // Wait for the chapter to render, then bring the asked-for part into view.
      requestAnimationFrame(() => {
        const el = next.chapter !== null && next.topic !== null ? document.getElementById(`c${next.chapter}-${next.topic}`) : null
        if (el) el.scrollIntoView({ block: 'start' })
        else window.scrollTo(0, 0)
      })
    }
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const hits = useMemo(() => search(query), [query])
  const searching = query.trim().length > 0
  const chapter = AGENT_GUIDE.find(c => c.n === open.chapter) ?? null
  const prev = chapter ? AGENT_GUIDE.find(c => c.n === chapter.n - 1) : undefined
  const next = chapter ? AGENT_GUIDE.find(c => c.n === chapter.n + 1) : undefined

  return (
    <div className="ag-page ag-guide">
      <div className="ag-search">
        <Icons.search size={20} aria-hidden="true" />
        <input
          className="ui-input"
          type="search"
          enterKeyHint="search"
          placeholder="Search the guide"
          aria-label="Search the guide"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </div>

      {searching ? (
        hits.length === 0 ? (
          <EmptyState icon="search" title="Nothing found" text="Try another word, such as saving, wallet, customer or commission." />
        ) : (
          <>
            <p className="ag-guide-count" aria-live="polite">{hits.length === 1 ? '1 result' : `${hits.length} results`}</p>
            <ul className="ui-card ui-card--list ag-guide-hits">
              {hits.map(h => (
                <li key={`${h.chapter.n}-${h.topic}`}>
                  <a className="ui-row ui-row--button" href={`#c${h.chapter.n}-${h.topic}`}>
                    <span className="ui-row-main">
                      <span className="ui-row-title ui-block">{h.title}</span>
                      <span className="ag-guide-hit-chapter ui-block">Chapter {h.chapter.n} · {h.chapter.title}</span>
                      <span className="ui-row-sub ui-block">{snippet(h.text, query)}</span>
                    </span>
                    <Icons.next size={18} className="ui-row-chevron" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </>
        )
      ) : chapter ? (
        <article className="ag-guide-chapter" aria-labelledby="guide-chapter-title">
          <a href="#" className="ag-guide-back"><Icons.back size={18} aria-hidden="true" /> All chapters</a>
          <p className="ag-guide-num">Chapter {chapter.n}</p>
          <h2 id="guide-chapter-title" className="ag-guide-title">{chapter.title}</h2>
          {chapter.intro && <p className="ag-guide-intro" dangerouslySetInnerHTML={{ __html: chapter.intro }} />}
          {chapter.topics.map((t, i) => (
            <section key={i} id={`c${chapter.n}-${i}`} className="ui-card ag-guide-topic">
              {t.title !== chapter.title && <h3 dangerouslySetInnerHTML={{ __html: t.title }} />}
              {/* Our own fixed guide text from agent-guide-content.ts, never user input. */}
              <div className="ag-guide-body" dangerouslySetInnerHTML={{ __html: t.html }} />
            </section>
          ))}
          <nav className="ag-guide-pager" aria-label="Other chapters">
            {prev ? (
              <a href={`#c${prev.n}`} className="ag-guide-pg">
                <span className="ag-guide-pg-label"><Icons.back size={16} aria-hidden="true" /> Previous</span>
                <span className="ag-guide-pg-title">{prev.title}</span>
              </a>
            ) : <span />}
            {next ? (
              <a href={`#c${next.n}`} className="ag-guide-pg ag-guide-pg--next">
                <span className="ag-guide-pg-label">Next <Icons.next size={16} aria-hidden="true" /></span>
                <span className="ag-guide-pg-title">{next.title}</span>
              </a>
            ) : <span />}
          </nav>
        </article>
      ) : (
        <>
          <div className="ui-section-head"><h2>Chapters</h2></div>
          <ol className="ui-card ui-card--list ag-guide-toc">
            {AGENT_GUIDE.map(c => (
              <li key={c.n}>
                <a className="ui-row ui-row--button" href={`#c${c.n}`}>
                  <span className="ag-guide-toc-n" aria-hidden="true">{c.n}</span>
                  <span className="ui-row-main"><span className="ui-row-title ui-block">{c.title}</span></span>
                  <Icons.next size={18} className="ui-row-chevron" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}
