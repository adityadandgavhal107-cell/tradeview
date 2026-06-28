import type { SignalData } from '../types'

interface Props {
  signals:        SignalData[]
  currencySymbol: string
}

function formatTime(unix: number): string {
  return new Date(unix * 1000).toLocaleTimeString([], {
    hour:   '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function formatDate(unix: number): string {
  const d = new Date(unix * 1000)
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${d.getDate()} ${months[d.getMonth()]}`
}

function patternLabel(p: string): string {
  return p
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, c => c.toUpperCase())
}

export default function SignalFeed({ signals, currencySymbol }: Props) {
  const reversed = [...signals].reverse()

  return (
    <div className="signal-feed">
      {/* Header */}
      <div className="signal-feed-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#e6edf3' }}>
            Signal Feed
          </span>
          <span style={{
            fontSize: '0.6rem', padding: '1px 7px', borderRadius: 10,
            background: '#58a6ff18', color: '#58a6ff', fontWeight: 700,
          }}>
            {signals.length}
          </span>
        </div>
        <span style={{ fontSize: '0.6rem', color: 'var(--color-muted)' }}>
          BB(20) + EMA(9)
        </span>
      </div>

      {/* Body */}
      <div className="signal-feed-body">
        {reversed.length === 0 ? (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', height: '100%', gap: 10,
            color: 'var(--color-muted)', textAlign: 'center', padding: '0 16px',
          }}>
            <div style={{ fontSize: '2rem', opacity: 0.2 }}>📡</div>
            <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#8b949e' }}>
              No signals yet
            </div>
            <div style={{ fontSize: '0.65rem', lineHeight: 1.5 }}>
              Start the bot to watch for confluence patterns
              (close above BB-mid &amp; EMA9)
            </div>
          </div>
        ) : (
          reversed.map((sig, i) => {
            const isBuy = sig.action === 'BUY'
            return (
              <div key={i} className={`signal-entry ${isBuy ? 'buy' : 'sell'}`}>

                {/* Row 1: date/time + action badge */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <span style={{
                    fontSize: '0.62rem', fontFamily: 'var(--font-mono)',
                    color: 'var(--color-muted)',
                  }}>
                    {formatDate(sig.timestamp)} · {formatTime(sig.timestamp)}
                  </span>
                  <span style={{
                    fontSize: '0.68rem', fontWeight: 800, padding: '2px 10px',
                    borderRadius: 3,
                    background: isBuy ? 'rgba(38,166,154,0.18)' : 'rgba(239,83,80,0.18)',
                    color:      isBuy ? '#26a69a' : '#ef5350',
                    border: `1px solid ${isBuy ? 'rgba(38,166,154,0.4)' : 'rgba(239,83,80,0.4)'}`,
                    letterSpacing: '0.06em',
                  }}>
                    {sig.action}
                  </span>
                </div>

                {/* Row 2: pattern name */}
                <div style={{
                  fontSize: '0.8rem', fontWeight: 700,
                  color: '#e6edf3', marginBottom: 7,
                }}>
                  {patternLabel(sig.pattern)}
                </div>

                {/* Row 3: price grid */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '3px 6px',
                  fontSize: '0.63rem',
                  fontFamily: 'var(--font-mono)',
                }}>
                  <div style={{ color: 'var(--color-muted)' }}>
                    Close&nbsp;<span style={{ color: '#d1d4dc' }}>
                      {currencySymbol}{sig.close.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ color: 'var(--color-muted)' }}>
                    Basis&nbsp;<span style={{ color: '#2979FF' }}>
                      {currencySymbol}{sig.bb_basis.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ color: 'var(--color-muted)' }}>
                    BB U&nbsp;<span style={{ color: '#26c6da' }}>
                      {currencySymbol}{sig.bb_upper.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ color: 'var(--color-muted)' }}>
                    BB L&nbsp;<span style={{ color: '#26c6da' }}>
                      {currencySymbol}{sig.bb_lower.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div style={{ color: 'var(--color-muted)', gridColumn: '1 / -1' }}>
                    EMA 9&nbsp;<span style={{ color: '#FF9800' }}>
                      {currencySymbol}{sig.ema9.toLocaleString(undefined, { maximumFractionDigits: 2 })}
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
