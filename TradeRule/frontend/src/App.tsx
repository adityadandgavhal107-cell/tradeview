import { useState, useCallback, useEffect } from 'react'
import WatchlistSidebar from './components/WatchlistSidebar'
import StockMonitor     from './components/StockMonitor'
import type { TabState, SymbolMeta, IndicatorSettings } from './types'
import { DEFAULT_SYMBOLS, DEFAULT_INDICATOR_SETTINGS } from './types'

let tabCounter = 0

// Generate a unique tab ID
const newTabId = () => `tab-${++tabCounter}-${Date.now()}`

export default function App() {
  const [tabs,        setTabs]        = useState<TabState[]>([])
  const [activeTabId, setActiveTabId] = useState<string>('')
  const [symbols,     setSymbols]     = useState<SymbolMeta[]>(DEFAULT_SYMBOLS)

  const [indicatorSettings, setIndicatorSettings] = useState<IndicatorSettings>(() => {
    const saved = localStorage.getItem('trade_rule_indicators')
    if (saved) {
      try {
        return { ...DEFAULT_INDICATOR_SETTINGS, ...JSON.parse(saved) }
      } catch (_) {}
    }
    return DEFAULT_INDICATOR_SETTINGS
  })

  // Save settings to localStorage
  useEffect(() => {
    localStorage.setItem('trade_rule_indicators', JSON.stringify(indicatorSettings))
  }, [indicatorSettings])

  // Fetch symbol catalog from backend (fallback to defaults)
  useEffect(() => {
    fetch('http://localhost:8000/api/symbols')
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.symbols)) setSymbols(d.symbols as SymbolMeta[]) })
      .catch(() => { /* use DEFAULT_SYMBOLS already set */ })
  }, [])

  // ── Tab management ─────────────────────────────────────────────────────────

  const addTab = useCallback((meta: SymbolMeta) => {
    const id: string = newTabId()
    const newTab: TabState = {
      id,
      meta,
      timeframe:  '5m',
      price:      null,
      changeAbs:  null,
      changePct:  null,
      connected:  false,
      botActive:  false,
    }
    setTabs(prev => [...prev, newTab])
    setActiveTabId(id)
  }, [])

  const closeTab = useCallback((id: string) => {
    setTabs(prev => {
      const next = prev.filter(t => t.id !== id)
      if (id === activeTabId) {
        // activate the nearest remaining tab
        setActiveTabId(next.length > 0 ? next[next.length - 1].id : '')
      }
      return next
    })
  }, [activeTabId])

  const updateTimeframe = useCallback((id: string, tf: string) => {
    setTabs(prev => prev.map(t => t.id === id ? { ...t, timeframe: tf } : t))
  }, [])

  const updatePrice = useCallback((
    id:        string,
    price:     number,
    changePct: number,
    changeAbs: number,
    connected: boolean,
    botActive: boolean,
  ) => {
    setTabs(prev =>
      prev.map(t => t.id === id ? { ...t, price, changePct, changeAbs, connected, botActive } : t)
    )
  }, [])


  return (
    <div style={{
      display: 'flex', flexDirection: 'column',
      height: '100vh', background: 'var(--color-bg)', overflow: 'hidden',
    }}>

      {/* ── Top nav ──────────────────────────────────────────────────────── */}
      <header className="app-header">
        {/* Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div style={{
            width: 24, height: 24, borderRadius: 6,
            background: 'linear-gradient(135deg, #2962ff 0%, #26a69a 100%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '0.8rem', boxShadow: '0 2px 8px rgba(41,98,255,0.35)', flexShrink: 0,
          }}>⚡</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
            <span style={{ fontWeight: 800, fontSize: '0.92rem', letterSpacing: '-0.02em', color: 'var(--color-bright)' }}>
              Trade<span style={{ color: 'var(--color-accent)' }}>Rule</span>
            </span>
            <span style={{
              fontSize: '0.53rem', padding: '1px 5px', borderRadius: 3,
              background: 'rgba(63,185,80,0.12)', color: '#3fb950',
              fontWeight: 700, border: '1px solid rgba(63,185,80,0.25)',
              letterSpacing: '0.06em',
            }}>LIVE</span>
          </div>
        </div>

        {/* Vertical divider */}
        <div style={{ width: 1, height: 18, background: 'var(--color-border2)', flexShrink: 0 }} />

        {/* Live connection counter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{
            width: 6, height: 6, borderRadius: '50%',
            background: tabs.some(t => t.connected) ? '#3fb950' : 'var(--color-border2)',
            animation: tabs.some(t => t.connected) ? 'pulse-scale 2s infinite' : 'none',
            display: 'inline-block', flexShrink: 0,
          }} />
          <span style={{ fontSize: '0.68rem', color: 'var(--color-muted)', fontFamily: 'var(--font-mono)' }}>
            {tabs.filter(t => t.connected).length}&nbsp;/&nbsp;{tabs.length}
          </span>
          <span style={{ fontSize: '0.65rem', color: 'var(--color-muted)' }}>live</span>
        </div>

        {/* Bot status pills */}
        {tabs.filter(t => t.botActive).length > 0 && (
          <>
            <div style={{ width: 1, height: 18, background: 'var(--color-border2)', flexShrink: 0 }} />
            <div style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '2px 8px', borderRadius: 20,
              background: 'rgba(239,83,80,0.1)', border: '1px solid rgba(239,83,80,0.25)',
            }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#ef5350', display: 'inline-block', animation: 'pulse-scale 1s infinite' }} />
              <span style={{ fontSize: '0.63rem', color: '#ef5350', fontWeight: 700 }}>
                {tabs.filter(t => t.botActive).length} Bot{tabs.filter(t => t.botActive).length > 1 ? 's' : ''} Running
              </span>
            </div>
          </>
        )}

        <div style={{ flex: 1 }} />

        {/* Disclaimer */}
        <div style={{
          fontSize: '0.58rem', color: '#3d4250', fontStyle: 'italic',
          maxWidth: 320, textAlign: 'right', lineHeight: 1.4,
        }}>
          Signal-only · No real orders · Yahoo Finance · XAU/USD via COMEX proxy
        </div>
      </header>

      {/* ── Body: sidebar + main ──────────────────────────────────────────── */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>

        {/* Watchlist sidebar */}
        <WatchlistSidebar
          tabs={tabs}
          activeTabId={activeTabId}
          onSelectTab={setActiveTabId}
          onCloseTab={closeTab}
          symbols={symbols}
          onAddSymbol={addTab}
        />

        {/* Main content area */}
        <main style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          overflow: 'hidden', minWidth: 0, position: 'relative',
        }}>

          {/* Tab bar */}
          {tabs.length > 0 && (
            <div className="tab-bar">
              {tabs.map(tab => {
                const isActive = tab.id === activeTabId
                const isUp     = (tab.changePct ?? 0) >= 0
                return (
                  <div
                    key={tab.id}
                    className={`tab-item${isActive ? ' active' : ''}`}
                    onClick={() => setActiveTabId(tab.id)}
                  >
                    <span style={{
                      width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
                      background: tab.connected ? '#3fb950' : '#444d56',
                    }} />
                    <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                      {tab.meta.label}
                    </span>
                    {tab.price != null && (
                      <span style={{
                        fontSize: '0.65rem', fontFamily: 'var(--font-mono)',
                        color: isUp ? '#3fb950' : '#f85149',
                      }}>
                        {tab.meta.currencySymbol}{tab.price.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </span>
                    )}
                    <button
                      className="tab-close"
                      onClick={e => { e.stopPropagation(); closeTab(tab.id) }}
                    >×</button>
                  </div>
                )
              })}
            </div>
          )}

          {/* Monitor area — ALL tabs are mounted, only active is visible
              This keeps WebSocket connections alive for all background tabs. */}
          <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
            {tabs.length === 0 ? (
              /* Empty state */
              <div className="empty-state">
                <div style={{ fontSize: '3.5rem', marginBottom: 20, opacity: 0.15 }}>📈</div>
                <h2 style={{ margin: 0, fontWeight: 800, fontSize: '1.3rem', color: '#c9d1d9' }}>
                  Nothing open yet
                </h2>
                <p style={{ margin: '8px 0 24px', color: 'var(--color-muted)', fontSize: '0.85rem', lineHeight: 1.6 }}>
                  Add a symbol from the watchlist to start monitoring live prices and running the confluence bot.
                </p>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {['BTC-USD', 'GC=F', 'AAPL'].map(sym => {
                    const meta = sym === 'GC=F'
                      ? symbols.find(s => s.symbol === 'GC=F' && s.label.startsWith('XAU'))
                      : symbols.find(s => s.symbol === sym)
                    return meta ? (
                      <button
                        key={sym}
                        onClick={() => addTab(meta)}
                        style={{
                          padding: '7px 16px', borderRadius: 6,
                          border: '1px solid var(--color-border2)',
                          background: 'var(--color-surface)',
                          color: 'var(--color-text)',
                          cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600,
                          transition: 'all 0.15s', fontFamily: 'var(--font-sans)',
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.borderColor = 'var(--color-accent)'
                          e.currentTarget.style.color = 'var(--color-bright)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.borderColor = 'var(--color-border2)'
                          e.currentTarget.style.color = 'var(--color-text)'
                        }}
                      >
                        {meta.currencySymbol} {meta.label}
                      </button>
                    ) : null
                  })}
                </div>
              </div>
            ) : (
              tabs.map(tab => (
                <div
                  key={tab.id}
                  style={{
                    position:   'absolute',
                    inset:      0,
                    display:    tab.id === activeTabId ? 'flex' : 'none',
                    flexDirection: 'column',
                  }}
                >
                  <StockMonitor
                    meta={tab.meta}
                    timeframe={tab.timeframe}
                    indicatorSettings={indicatorSettings}
                    onUpdateIndicatorSettings={setIndicatorSettings}
                    onTimeframeChange={tf => updateTimeframe(tab.id, tf)}
                    onPriceUpdate={(p, cp, ca, conn, bot) =>
                      updatePrice(tab.id, p, cp, ca, conn, bot)
                    }
                  />
                </div>
              ))
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
