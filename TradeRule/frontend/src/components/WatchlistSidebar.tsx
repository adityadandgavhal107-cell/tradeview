import { useState } from 'react'
import type { TabState, SymbolMeta, SymbolCategory } from '../types'

interface Props {
  tabs:          TabState[]
  activeTabId:   string
  onSelectTab:   (id: string) => void
  onCloseTab:    (id: string) => void
  symbols:       SymbolMeta[]
  onAddSymbol:   (meta: SymbolMeta) => void
}

const CATEGORIES: SymbolCategory[] = ['India', 'US', 'Crypto', 'Commodities', 'Forex']
const CATEGORY_ICONS: Record<SymbolCategory, string> = {
  India:  '🇮🇳',
  US:     '🇺🇸',
  Crypto: '₿',
  Commodities: '🪙',
  Forex: '💱',
}

export default function WatchlistSidebar({
  tabs, activeTabId, onSelectTab, onCloseTab, symbols, onAddSymbol,
}: Props) {
  const [showModal, setShowModal] = useState(false)
  const [search,    setSearch]    = useState('')
  const [catFilter, setCatFilter] = useState<string>('All')

  // Use symbol+label composite key to distinguish GC=F (Gold Futures) vs GC=F (XAU/USD)
  const openSymbolKeys = new Set(tabs.map(t => `${t.meta.symbol}::${t.meta.label}`))

  const filtered = symbols.filter(s => {
    const matchCat = catFilter === 'All' || s.category === catFilter
    const q = search.toLowerCase()
    const matchSearch = !q
      || s.symbol.toLowerCase().includes(q)
      || s.label.toLowerCase().includes(q)
    return matchCat && matchSearch
  })

  const grouped = CATEGORIES.reduce<Record<string, SymbolMeta[]>>((acc, cat) => {
    acc[cat] = filtered.filter(s => s.category === cat)
    return acc
  }, {} as Record<string, SymbolMeta[]>)

  return (
    <>
      {/* ── Sidebar ─────────────────────────────────────────────────────── */}
      <aside className="watchlist-sidebar">
        {/* Header */}
        <div className="watchlist-header">
          <span style={{ fontSize: '0.65rem', fontWeight: 800, letterSpacing: '0.08em', color: 'var(--color-muted)' }}>
            WATCHLIST
          </span>
          <button
            className="btn-add-symbol"
            onClick={() => setShowModal(true)}
          >
            + Add
          </button>
        </div>

        {/* Tab list */}
        <div className="watchlist-list">
          {tabs.length === 0 ? (
            <div style={{
              padding: '24px 14px', textAlign: 'center',
              color: 'var(--color-muted)', fontSize: '0.72rem', lineHeight: 1.6,
            }}>
              <div style={{ fontSize: '1.5rem', marginBottom: 8, opacity: 0.3 }}>📊</div>
              No symbols open.
              <br />
              Click <strong style={{ color: '#58a6ff' }}>+ Add</strong> to start.
            </div>
          ) : (
            tabs.map(tab => {
              const isActive = tab.id === activeTabId
              const isUp     = (tab.changePct ?? 0) >= 0
              return (
                <div
                  key={tab.id}
                  className={`watchlist-item${isActive ? ' active' : ''}`}
                  onClick={() => onSelectTab(tab.id)}
                >
                  {/* Colour dot */}
                  <div style={{
                    width: 6, height: 6, borderRadius: '50%', flexShrink: 0, marginTop: 1,
                    background: tab.connected
                      ? (tab.botActive ? '#3fb950' : '#58a6ff')
                      : '#444d56',
                    animation: tab.connected ? 'pulse 2.5s ease-in-out infinite' : 'none',
                  }} />

                  {/* Symbol info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginBottom: 2 }}>
                      <span style={{
                        fontSize: '0.78rem', fontWeight: 700, color: '#e6edf3',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>
                        {tab.meta.label}
                      </span>
                      {tab.botActive && (
                        <span style={{
                          fontSize: '0.55rem', padding: '1px 5px', borderRadius: 3,
                          background: '#3fb95020', color: '#3fb950', fontWeight: 700,
                          flexShrink: 0,
                        }}>BOT</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{
                        fontSize: '0.72rem', fontFamily: 'var(--font-mono)', color: '#c9d1d9',
                      }}>
                        {tab.price != null
                          ? `${tab.meta.currencySymbol}${tab.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                          : '—'}
                      </span>
                      {tab.changePct != null && (
                        <span style={{
                          fontSize: '0.65rem', fontFamily: 'var(--font-mono)', fontWeight: 600,
                          color: isUp ? '#3fb950' : '#f85149',
                        }}>
                          {isUp ? '+' : ''}{tab.changePct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Close button */}
                  <button
                    onClick={e => { e.stopPropagation(); onCloseTab(tab.id) }}
                    className="watchlist-close-btn"
                  >
                    ×
                  </button>
                </div>
              )
            })
          )}
        </div>
      </aside>

      {/* ── Add Symbol Modal ─────────────────────────────────────────────── */}
      {showModal && (
        <div
          className="modal-overlay"
          onClick={() => { setShowModal(false); setSearch('') }}
        >
          <div
            className="modal-box"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="modal-header">
              <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>Add Symbol</span>
              <button
                onClick={() => { setShowModal(false); setSearch('') }}
                style={{
                  background: 'none', border: 'none', color: 'var(--color-muted)',
                  cursor: 'pointer', fontSize: '1.3rem', lineHeight: 1,
                }}
              >×</button>
            </div>

            {/* Search input */}
            <div style={{ padding: '12px 16px 8px' }}>
              <input
                autoFocus
                placeholder="Search by symbol or name…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="modal-search"
              />
            </div>

            {/* Category pills */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, padding: '0 16px 10px' }}>
              {['All', ...CATEGORIES].map(cat => (
                <button
                  key={cat}
                  onClick={() => setCatFilter(cat)}
                  className={`cat-pill${catFilter === cat ? ' active' : ''}`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Symbol list */}
            <div style={{ overflowY: 'auto', flex: 1, padding: '0 8px 12px' }}>
              {(catFilter === 'All' ? CATEGORIES : [catFilter as SymbolCategory]).map(cat => {
                const rows = catFilter === 'All' ? grouped[cat] : filtered.filter(s => s.category === cat)
                if (rows.length === 0) return null
                return (
                  <div key={cat}>
                    <div style={{
                      fontSize: '0.6rem', fontWeight: 700, letterSpacing: '0.08em',
                      color: 'var(--color-muted)', padding: '8px 8px 4px',
                      textTransform: 'uppercase',
                    }}>
                      {CATEGORY_ICONS[cat as SymbolCategory]} {cat.toUpperCase()}
                    </div>
                    {rows.map(s => {
                      const alreadyOpen = openSymbolKeys.has(`${s.symbol}::${s.label}`)
                      return (
                        <div
                        key={`${s.symbol}::${s.label}`}
                          className={`modal-symbol-row${alreadyOpen ? ' disabled' : ''}`}
                          onClick={() => {
                            if (!alreadyOpen) {
                              onAddSymbol(s)
                              setShowModal(false)
                              setSearch('')
                            }
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#e6edf3' }}>{s.symbol}</span>
                              <span style={{
                                fontSize: '0.58rem', padding: '1px 5px', borderRadius: 3,
                                background: '#21262d', color: 'var(--color-muted)', fontWeight: 600,
                              }}>{s.exchange}</span>
                            </div>
                            <div style={{ fontSize: '0.7rem', color: 'var(--color-muted)', marginTop: 2 }}>{s.label}</div>
                          </div>
                          {alreadyOpen
                            ? <span style={{ fontSize: '0.65rem', color: 'var(--color-muted)' }}>Open</span>
                            : <span style={{ fontSize: '0.8rem', color: '#58a6ff', fontWeight: 700 }}>+</span>
                          }
                        </div>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
