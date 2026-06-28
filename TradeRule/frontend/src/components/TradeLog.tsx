import type { SymbolMeta, Trade } from '../types'

interface Props {
  trades: Trade[]
  meta: SymbolMeta
}

function formatTime(unix: number): string {
  return new Date(unix * 1000).toLocaleTimeString([], {
    hour:   '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export default function TradeLog({ trades, meta }: Props) {
  const isUp = (val: number) => val >= 0

  return (
    <div className="signal-feed" style={{ height: '100%' }}>
      <div className="signal-feed-header">
        <span style={{ fontWeight: 800, fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Completed Trades ({trades.length})
        </span>
      </div>

      <div className="signal-feed-body">
        {trades.length === 0 ? (
          <div style={{
            display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center',
            color: 'var(--color-muted)', fontSize: '0.78rem', textAlign: 'center', padding: 20
          }}>
            No trades completed yet. Signals will trigger virtual entries.
          </div>
        ) : (
          [...trades].reverse().map((t, idx) => {
            const up = isUp(t.pnl)
            return (
              <div
                key={idx}
                className={`signal-entry ${up ? 'buy' : 'sell'}`}
                style={{ fontSize: '0.78rem' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <span style={{ fontWeight: 800, color: t.type === 'LONG' ? 'var(--color-green)' : 'var(--color-red)' }}>
                      {t.type} {t.qty.toFixed(2)} units
                    </span>
                    <span style={{
                      fontSize: '0.58rem', padding: '1px 5px', borderRadius: 4, fontWeight: 700, marginLeft: 6,
                      background: t.exitReason === 'STOP LOSS' ? '#f8514915' : t.exitReason === 'TAKE PROFIT' ? '#3fb95015' : '#58a6ff15',
                      color: t.exitReason === 'STOP LOSS' ? 'var(--color-red)' : t.exitReason === 'TAKE PROFIT' ? 'var(--color-green)' : 'var(--color-accent)',
                      border: `1px solid ${t.exitReason === 'STOP LOSS' ? '#f8514930' : t.exitReason === 'TAKE PROFIT' ? '#3fb95030' : '#58a6ff30'}`,
                      letterSpacing: '0.02em', textTransform: 'uppercase'
                    }}>
                      {t.exitReason}
                    </span>
                  </div>
                  <span style={{
                    fontFamily: 'var(--font-mono)', fontWeight: 700,
                    color: up ? 'var(--color-green)' : 'var(--color-red)'
                  }}>
                    {up ? '+' : ''}{meta.currencySymbol}{t.pnl.toLocaleString(undefined, { maximumFractionDigits: 2 })} ({up ? '+' : ''}{t.pnlPct.toFixed(2)}%)
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, color: 'var(--color-muted)', fontSize: '0.72rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Entry Price:</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text)' }}>
                      {meta.currencySymbol}{t.entryPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Exit Price:</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text)' }}>
                      {meta.currencySymbol}{t.exitPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', margin: '2px 0 4px' }}>
                    <span>Duration:</span>
                    <span>
                      {formatTime(t.entryTime)} → {formatTime(t.exitTime)}
                    </span>
                  </div>
                  
                  {/* Account equity balance line */}
                  <div style={{
                    display: 'flex', justifyContent: 'space-between',
                    borderTop: '1px dashed var(--color-border)', paddingTop: 4,
                    fontSize: '0.75rem', color: 'var(--color-text)'
                  }}>
                    <span style={{ fontWeight: 600, color: 'var(--color-muted)' }}>Balance:</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                      {meta.currencySymbol}{t.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
