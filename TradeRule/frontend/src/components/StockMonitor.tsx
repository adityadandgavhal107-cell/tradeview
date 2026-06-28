import { useEffect, useState, useMemo } from 'react'
import { useLiveWs } from '../hooks/useLiveWs'
import PriceChart      from './PriceChart'
import TimeframePicker from './TimeframePicker'
import SignalFeed      from './SignalFeed'
import TradeLog        from './TradeLog'
import type { SymbolMeta, IndicatorSettings, ActivePosition, Trade } from '../types'

interface Props {
  meta:                      SymbolMeta
  timeframe:                 string
  indicatorSettings:         IndicatorSettings
  onUpdateIndicatorSettings: (settings: IndicatorSettings) => void
  onTimeframeChange:         (tf: string) => void
  onPriceUpdate:             (price: number, changePct: number, changeAbs: number, connected: boolean, botActive: boolean) => void
}

export default function StockMonitor({
  meta,
  timeframe,
  indicatorSettings,
  onUpdateIndicatorSettings,
  onTimeframeChange,
  onPriceUpdate,
}: Props) {
  const [showSettings, setShowSettings] = useState(false)
  const [activeRightTab, setActiveRightTab] = useState<'signals' | 'trades'>('signals')
  const [
    { candles, signals, status, connected, botActive, error, initializing },
    { startBot, stopBot },
  ] = useLiveWs(meta.symbol, timeframe)

  // ── Capital and Trade Size settings ───────────────────────────────────────
  const defaultCapital = meta.currencySymbol === '₹' ? 100000 : 10000
  const defaultTradeSize = meta.currencySymbol === '₹' ? 20000 : 2000

  const [startingCapital, setStartingCapital] = useState<number>(() => {
    const saved = localStorage.getItem(`trade_rule_starting_capital_${meta.currencySymbol}`)
    return saved ? parseFloat(saved) : defaultCapital
  })

  const [tradeAmount, setTradeAmount] = useState<number>(() => {
    const saved = localStorage.getItem(`trade_rule_trade_amount_${meta.currencySymbol}`)
    return saved ? parseFloat(saved) : defaultTradeSize
  })

  const [sizeMode, setSizeMode] = useState<'CASH' | 'UNITS' | 'PERCENT'>(() => {
    const saved = localStorage.getItem(`trade_rule_size_mode_${meta.currencySymbol}`)
    return (saved as any) || 'CASH'
  })

  const [stopLossPct, setStopLossPct] = useState<number>(() => {
    const saved = localStorage.getItem(`trade_rule_stop_loss_pct_${meta.currencySymbol}`)
    return saved ? parseFloat(saved) : 1.5
  })

  const [takeProfitPct, setTakeProfitPct] = useState<number>(() => {
    const saved = localStorage.getItem(`trade_rule_take_profit_pct_${meta.currencySymbol}`)
    return saved ? parseFloat(saved) : 3.0
  })

  // Persist settings
  useEffect(() => {
    localStorage.setItem(`trade_rule_starting_capital_${meta.currencySymbol}`, startingCapital.toString())
  }, [startingCapital, meta.currencySymbol])

  useEffect(() => {
    localStorage.setItem(`trade_rule_trade_amount_${meta.currencySymbol}`, tradeAmount.toString())
  }, [tradeAmount, meta.currencySymbol])

  useEffect(() => {
    localStorage.setItem(`trade_rule_size_mode_${meta.currencySymbol}`, sizeMode)
  }, [sizeMode, meta.currencySymbol])

  useEffect(() => {
    localStorage.setItem(`trade_rule_stop_loss_pct_${meta.currencySymbol}`, stopLossPct.toString())
  }, [stopLossPct, meta.currencySymbol])

  useEffect(() => {
    localStorage.setItem(`trade_rule_take_profit_pct_${meta.currencySymbol}`, takeProfitPct.toString())
  }, [takeProfitPct, meta.currencySymbol])

  // ── Virtual Trading Logic ──────────────────────────────────────────────────
  const { completedTrades, activePos, realizedPnl } = useMemo(() => {
    const completed: Trade[] = []
    let active: ActivePosition | null = null
    let rPnl = 0
    let currentCapital = startingCapital

    // Build a map of signals by timestamp for fast lookup
    const signalMap = new Map<number, typeof signals[0]>()
    for (const sig of signals) {
      signalMap.set(sig.timestamp, sig)
    }

    // Process candles in chronological order
    const sortedCandles = [...candles].sort((a, b) => a.timestamp - b.timestamp)

    for (const c of sortedCandles) {
      const sig = signalMap.get(c.timestamp)

      // 1. Check for Stop Loss / Take Profit if we have an active position
      if (active) {
        let hitSL = false
        let hitTP = false

        if (active.type === 'LONG') {
          if (stopLossPct > 0 && c.low <= active.slPrice) {
            hitSL = true
          } else if (takeProfitPct > 0 && c.high >= active.tpPrice) {
            hitTP = true
          }
        } else { // SHORT
          if (stopLossPct > 0 && c.high >= active.slPrice) {
            hitSL = true
          } else if (takeProfitPct > 0 && c.low <= active.tpPrice) {
            hitTP = true
          }
        }

        if (hitSL) {
          const exitPrice = active.slPrice
          const pnl = active.type === 'LONG'
            ? (exitPrice - active.entryPrice) * active.qty
            : (active.entryPrice - exitPrice) * active.qty
          const pnlPct = active.type === 'LONG'
            ? ((exitPrice - active.entryPrice) / active.entryPrice) * 100
            : ((active.entryPrice - exitPrice) / active.entryPrice) * 100

          currentCapital += pnl
          completed.push({
            type: active.type,
            qty: active.qty,
            entryPrice: active.entryPrice,
            exitPrice,
            entryTime: active.entryTime,
            exitTime: c.timestamp,
            pnl,
            pnlPct,
            exitReason: 'STOP LOSS',
            balance: currentCapital,
          })
          rPnl += pnl
          active = null
        } else if (hitTP) {
          const exitPrice = active.tpPrice
          const pnl = active.type === 'LONG'
            ? (exitPrice - active.entryPrice) * active.qty
            : (active.entryPrice - exitPrice) * active.qty
          const pnlPct = active.type === 'LONG'
            ? ((exitPrice - active.entryPrice) / active.entryPrice) * 100
            : ((active.entryPrice - exitPrice) / active.entryPrice) * 100

          currentCapital += pnl
          completed.push({
            type: active.type,
            qty: active.qty,
            entryPrice: active.entryPrice,
            exitPrice,
            entryTime: active.entryTime,
            exitTime: c.timestamp,
            pnl,
            pnlPct,
            exitReason: 'TAKE PROFIT',
            balance: currentCapital,
          })
          rPnl += pnl
          active = null
        }
      }

      // 2. Check for signal trigger
      if (sig) {
        const isBuy = sig.action === 'BUY'

        if (isBuy) {
          // If we have an active SHORT position, close it first (REVERSAL)
          if (active && active.type === 'SHORT') {
            const exitPrice = sig.close
            const pnl = (active.entryPrice - exitPrice) * active.qty
            const pnlPct = ((active.entryPrice - exitPrice) / active.entryPrice) * 100

            currentCapital += pnl
            completed.push({
              type: 'SHORT',
              qty: active.qty,
              entryPrice: active.entryPrice,
              exitPrice,
              entryTime: active.entryTime,
              exitTime: sig.timestamp,
              pnl,
              pnlPct,
              exitReason: 'REVERSAL',
              balance: currentCapital,
            })
            rPnl += pnl
            active = null
          }

          // Open LONG position if flat
          if (!active) {
            let qty = 0
            const currentEquity = startingCapital + rPnl

            if (sizeMode === 'CASH') {
              qty = tradeAmount / sig.close
            } else if (sizeMode === 'UNITS') {
              qty = tradeAmount
            } else if (sizeMode === 'PERCENT') {
              qty = (currentEquity * (tradeAmount / 100)) / sig.close
            }

            const slPrice = stopLossPct > 0 ? sig.close * (1 - stopLossPct / 100) : 0
            const tpPrice = takeProfitPct > 0 ? sig.close * (1 + takeProfitPct / 100) : 0

            active = {
              type: 'LONG',
              qty,
              entryPrice: sig.close,
              entryTime: sig.timestamp,
              slPrice,
              tpPrice,
            }
          }
        } else { // SELL signal
          // If we have an active LONG position, close it first (REVERSAL)
          if (active && active.type === 'LONG') {
            const exitPrice = sig.close
            const pnl = (exitPrice - active.entryPrice) * active.qty
            const pnlPct = ((exitPrice - active.entryPrice) / active.entryPrice) * 100

            currentCapital += pnl
            completed.push({
              type: 'LONG',
              qty: active.qty,
              entryPrice: active.entryPrice,
              exitPrice,
              entryTime: active.entryTime,
              exitTime: sig.timestamp,
              pnl,
              pnlPct,
              exitReason: 'REVERSAL',
              balance: currentCapital,
            })
            rPnl += pnl
            active = null
          }

          // Open SHORT position if flat
          if (!active) {
            let qty = 0
            const currentEquity = startingCapital + rPnl

            if (sizeMode === 'CASH') {
              qty = tradeAmount / sig.close
            } else if (sizeMode === 'UNITS') {
              qty = tradeAmount
            } else if (sizeMode === 'PERCENT') {
              qty = (currentEquity * (tradeAmount / 100)) / sig.close
            }

            const slPrice = stopLossPct > 0 ? sig.close * (1 + stopLossPct / 100) : 0
            const tpPrice = takeProfitPct > 0 ? sig.close * (1 - takeProfitPct / 100) : 0

            active = {
              type: 'SHORT',
              qty,
              entryPrice: sig.close,
              entryTime: sig.timestamp,
              slPrice,
              tpPrice,
            }
          }
        }
      }
    }

    return { completedTrades: completed, activePos: active, realizedPnl: rPnl }
  }, [candles, signals, startingCapital, tradeAmount, sizeMode, stopLossPct, takeProfitPct])

  const unrealizedPnl = useMemo(() => {
    if (!activePos || !status?.price) return 0
    if (activePos.type === 'LONG') {
      return (status.price - activePos.entryPrice) * activePos.qty
    } else {
      return (activePos.entryPrice - status.price) * activePos.qty
    }
  }, [activePos, status?.price])

  const netPnL = realizedPnl + unrealizedPnl
  const winRate = useMemo(() => {
    if (completedTrades.length === 0) return 0
    const wins = completedTrades.filter((t: any) => t.pnl > 0).length
    return (wins / completedTrades.length) * 100
  }, [completedTrades])


  // Notify parent of price changes (for the watchlist sidebar ticker)
  useEffect(() => {
    if (status) {
      onPriceUpdate(
        status.price,
        status.change_pct,
        status.change_abs,
        connected,
        botActive,
      )
    }
  }, [status, connected, botActive]) // eslint-disable-line react-hooks/exhaustive-deps

  const isUp = (status?.change_pct ?? 0) >= 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>

      {/* ── Symbol header ────────────────────────────────────────────────── */}
      <div className="monitor-header">
        {/* Symbol identity */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <span className="monitor-symbol-name">{meta.symbol}</span>
          <span className="badge-exchange">{meta.exchange}</span>
          <span className={`badge-live ${connected ? 'on' : 'off'}`}>
            <span className="live-dot" />
            {connected ? 'LIVE' : 'OFFLINE'}
          </span>
        </div>

        <div className="monitor-sep" />

        {/* Label */}
        <span style={{ fontSize: '0.65rem', color: 'var(--color-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
          {meta.label}
        </span>

        <div className="monitor-sep" />

        {/* Price */}
        {status?.price != null && (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexShrink: 0 }}>
            <span style={{
              fontFamily: 'var(--font-mono)', fontSize: '1.5rem',
              fontWeight: 800, color: 'var(--color-bright)', letterSpacing: '-0.02em',
            }}>
              {meta.currencySymbol}
              {status.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
            <span style={{
              fontFamily: 'var(--font-mono)', fontSize: '0.85rem', fontWeight: 700,
              color: isUp ? 'var(--color-green)' : 'var(--color-red)',
            }}>
              {isUp ? '▲' : '▼'}{' '}
              {meta.currencySymbol}{Math.abs(status.change_abs).toLocaleString(undefined, { maximumFractionDigits: 2 })}
              {' '}({isUp ? '+' : ''}{status.change_pct.toFixed(2)}%)
            </span>
          </div>
        )}

        <div className="monitor-sep" />

        {/* BB Upper / Lower indicator pills — TV-style */}
        {(() => {
          const last = candles.length > 0 ? candles[candles.length - 1] : null
          if (!indicatorSettings.showBB || !last?.bb_upper) return null
          return (
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <span style={{
                fontSize: '0.72rem', padding: '3px 10px', borderRadius: 4,
                background: 'rgba(38,198,218,0.12)', color: '#26c6da',
                fontWeight: 700, fontFamily: 'var(--font-mono)',
                border: '1px solid rgba(38,198,218,0.25)',
              }}>
                BB {meta.currencySymbol}{last.bb_upper.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </span>
              <span style={{
                fontSize: '0.72rem', padding: '3px 10px', borderRadius: 4,
                background: 'rgba(38,198,218,0.07)', color: '#26c6da',
                fontWeight: 700, fontFamily: 'var(--font-mono)',
                border: '1px solid rgba(38,198,218,0.2)',
                opacity: 0.75,
              }}>
                {meta.currencySymbol}{last.bb_lower?.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </span>
            </div>
          )
        })()}

        <div style={{ flex: 1 }} />

        {/* Timeframe picker */}
        <TimeframePicker value={timeframe} onChange={onTimeframeChange} />

        <div className="monitor-sep" />

        {/* Bot button */}
        <button
          onClick={() => (botActive ? stopBot() : startBot())}
          disabled={!connected}
          className={`bot-btn ${botActive ? 'active' : 'inactive'}`}
        >
          {botActive ? (
            <><span className="bot-dot" />Stop Bot</>
          ) : (
            <>▶&nbsp;Start Bot</>
          )}
        </button>

        {/* Settings button */}
        <button
          onClick={() => setShowSettings(true)}
          className="settings-btn"
          title="Indicator Settings"
        >
          ⚙ Indicators
        </button>
      </div>

      {/* ── Trading Summary / Risk Control Bar ──────────────────────────── */}
      <div className="trading-summary-bar">
        {/* Inputs group */}
        <div className="tsb-group">
          <label className="trading-input-label">
            <span>Capital</span>
            <input
              type="number"
              className="trading-input"
              value={startingCapital}
              onChange={e => setStartingCapital(Math.max(0, parseFloat(e.target.value) || 0))}
            />
          </label>
          <label className="trading-input-label">
            <span>Size</span>
            <select
              className="trading-input"
              value={sizeMode}
              onChange={e => setSizeMode(e.target.value as any)}
            >
              <option value="CASH">Cash ▾</option>
              <option value="UNITS">Units ▾</option>
              <option value="PERCENT">% Eq ▾</option>
            </select>
          </label>
          <label className="trading-input-label">
            <span>{sizeMode === 'CASH' ? 'Amount' : sizeMode === 'UNITS' ? 'Units' : '% Size'}</span>
            <input
              type="number"
              className="trading-input"
              style={{ width: sizeMode === 'CASH' ? 95 : 65 }}
              value={tradeAmount}
              onChange={e => setTradeAmount(Math.max(0, parseFloat(e.target.value) || 0))}
            />
          </label>
          <label className="trading-input-label">
            <span>SL%</span>
            <input
              type="number" step="0.1"
              className="trading-input"
              style={{ width: 60 }}
              value={stopLossPct}
              onChange={e => setStopLossPct(Math.max(0, parseFloat(e.target.value) || 0))}
            />
          </label>
          <label className="trading-input-label">
            <span>TP%</span>
            <input
              type="number" step="0.1"
              className="trading-input"
              style={{ width: 60 }}
              value={takeProfitPct}
              onChange={e => setTakeProfitPct(Math.max(0, parseFloat(e.target.value) || 0))}
            />
          </label>
        </div>

        {/* Stats group */}
        <div className="tsb-group">
          <div className="trading-stat-item">
            <span className="trading-stat-label">Realized PnL</span>
            <span className={`trading-stat-value ${realizedPnl >= 0 ? 'up' : 'down'}`}>
              {meta.currencySymbol}{realizedPnl.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="trading-stat-item">
            <span className="trading-stat-label">Unrealized PnL</span>
            <span className={`trading-stat-value ${unrealizedPnl >= 0 ? 'up' : 'down'}`}>
              {meta.currencySymbol}{unrealizedPnl.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="trading-stat-item">
            <span className="trading-stat-label">Net Equity</span>
            <span className="trading-stat-value" style={{ color: netPnL >= 0 ? 'var(--color-green)' : 'var(--color-red)' }}>
              {meta.currencySymbol}{(startingCapital + netPnL).toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="trading-stat-item">
            <span className="trading-stat-label">Win Rate</span>
            <span className="trading-stat-value" style={{ color: winRate >= 50 ? 'var(--color-green)' : 'var(--color-text)' }}>
              {winRate.toFixed(1)}%
            </span>
          </div>
          <div className="trading-stat-item">
            <span className="trading-stat-label">Trades</span>
            <span className="trading-stat-value" style={{ color: 'var(--color-text)' }}>
              {completedTrades.length}
            </span>
          </div>
        </div>

        {/* Active position – right-most group */}
        <div className="tsb-group" style={{ marginLeft: 'auto', borderRight: 'none', borderLeft: '1px solid var(--color-border)' }}>
          <span style={{ color: 'var(--color-muted)', fontSize: '0.68rem', fontWeight: 600 }}>Pos:</span>
          {activePos ? (
            <>
              <span className={`pos-badge ${activePos.type === 'LONG' ? 'long' : 'short'}`}>
                {activePos.type}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '0.72rem', color: 'var(--color-text)' }}>
                {activePos.qty.toFixed(2)} @ {meta.currencySymbol}{activePos.entryPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </span>
            </>
          ) : (
            <span style={{ color: 'var(--color-muted)', fontStyle: 'italic', fontSize: '0.72rem' }}>Flat</span>
          )}
        </div>
      </div>

      {/* ── Chart + Right Panel area ──────────────────────────────────────── */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>

        {/* Chart area */}
        <div style={{ flex: 1, overflow: 'hidden', position: 'relative', minWidth: 0 }}>
          {initializing ? (
            <div className="monitor-placeholder">
              <div className="spinner" />
              <div style={{ fontSize: '0.8rem', color: 'var(--color-muted)', marginTop: 14 }}>
                Loading {meta.symbol}…
              </div>
            </div>
          ) : error ? (
            <div className="monitor-placeholder">
              <div style={{ fontSize: '2rem', marginBottom: 10 }}>⚠️</div>
              <div style={{ fontSize: '0.78rem', color: '#f85149', maxWidth: 320, textAlign: 'center', lineHeight: 1.6 }}>
                {error}
              </div>
            </div>
          ) : (
            <PriceChart candles={candles} signals={signals} settings={indicatorSettings} />
          )}
        </div>

        {/* Right Tabbed Panel */}
        <div className="signal-feed-panel" style={{ display: 'flex', flexDirection: 'column' }}>
          {/* Tab headers */}
          <div style={{ display: 'flex', borderBottom: '1px solid var(--color-border)', flexShrink: 0, background: '#1a1e2990' }}>
            <button
              onClick={() => setActiveRightTab('signals')}
              className={`panel-tab-btn ${activeRightTab === 'signals' ? 'active' : ''}`}
            >
              Signal Feed
            </button>
            <button
              onClick={() => setActiveRightTab('trades')}
              className={`panel-tab-btn ${activeRightTab === 'trades' ? 'active' : ''}`}
            >
              Trade Log
            </button>
          </div>

          <div style={{ flex: 1, overflow: 'hidden' }}>
            {activeRightTab === 'signals' ? (
              <SignalFeed signals={signals} currencySymbol={meta.currencySymbol} />
            ) : (
              <TradeLog trades={completedTrades} meta={meta} />
            )}
          </div>
        </div>
      </div>

      {/* ── Indicator Settings Modal ────────────────────────────────────────── */}
      {showSettings && (
        <div className="modal-overlay" onClick={() => setShowSettings(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ width: 360 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.05rem', color: '#e6edf3' }}>Indicator Settings</h3>
              <button
                onClick={() => setShowSettings(false)}
                style={{
                  background: 'none', border: 'none', color: 'var(--color-muted)',
                  fontSize: '1.25rem', cursor: 'pointer', opacity: 0.7, padding: 0
                }}
                onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                onMouseLeave={e => e.currentTarget.style.opacity = '0.7'}
              >
                ×
              </button>
            </div>
            
            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Bollinger Bands Section */}
              <div style={{
                background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)', padding: 14
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--color-accent)' }}>Bollinger Bands (20, 2)</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
                    <input
                      type="checkbox"
                      checked={indicatorSettings.showBB}
                      onChange={e => onUpdateIndicatorSettings({ ...indicatorSettings, showBB: e.target.checked })}
                    />
                    <span style={{ fontSize: '0.78rem', color: 'var(--color-text)' }}>Show</span>
                  </label>
                </div>
                
                {indicatorSettings.showBB && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                      <span style={{ color: 'var(--color-muted)' }}>Basis Line Color</span>
                      <input
                        type="color"
                        className="color-input"
                        value={indicatorSettings.bbBasisColor}
                        onChange={e => onUpdateIndicatorSettings({
                          ...indicatorSettings,
                          bbBasisColor: e.target.value,
                          bbUpperColor: e.target.value,
                          bbLowerColor: e.target.value,
                        })}
                      />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                      <span style={{ color: 'var(--color-muted)' }}>Upper Band Color</span>
                      <input
                        type="color"
                        className="color-input"
                        value={indicatorSettings.bbUpperColor}
                        onChange={e => onUpdateIndicatorSettings({ ...indicatorSettings, bbUpperColor: e.target.value })}
                      />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                      <span style={{ color: 'var(--color-muted)' }}>Lower Band Color</span>
                      <input
                        type="color"
                        className="color-input"
                        value={indicatorSettings.bbLowerColor}
                        onChange={e => onUpdateIndicatorSettings({ ...indicatorSettings, bbLowerColor: e.target.value })}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* EMA 9 Section */}
              <div style={{
                background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)', padding: 14
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <span style={{ fontWeight: 700, fontSize: '0.88rem', color: '#ff9800' }}>EMA 9</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
                    <input
                      type="checkbox"
                      checked={indicatorSettings.showEMA}
                      onChange={e => onUpdateIndicatorSettings({ ...indicatorSettings, showEMA: e.target.checked })}
                    />
                    <span style={{ fontSize: '0.78rem', color: 'var(--color-text)' }}>Show</span>
                  </label>
                </div>

                {indicatorSettings.showEMA && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                    <span style={{ color: 'var(--color-muted)' }}>Line Color</span>
                    <input
                      type="color"
                      className="color-input"
                      value={indicatorSettings.ema9Color}
                      onChange={e => onUpdateIndicatorSettings({ ...indicatorSettings, ema9Color: e.target.value })}
                    />
                  </div>
                )}
              </div>
            </div>

            <div style={{
              padding: '12px 20px', borderTop: '1px solid var(--color-border)',
              display: 'flex', justifyContent: 'flex-end', gap: 10, background: 'var(--color-surface)'
            }}>
              <button
                className="settings-btn"
                onClick={() => setShowSettings(false)}
                style={{ padding: '6px 16px', borderRadius: 'var(--radius-md)', background: 'var(--color-bg)' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
