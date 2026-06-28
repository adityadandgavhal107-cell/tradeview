// ─────────────────────────────────────────────────────────────────────────────
// Core live data types — matching the backend WebSocket message format exactly
// ─────────────────────────────────────────────────────────────────────────────

export interface LiveCandleData {
  timestamp: number        // Unix seconds (UTC) — used directly by lightweight-charts
  open:      number
  high:      number
  low:       number
  close:     number
  volume:    number
  bb_basis:  number | null // BB middle band (SMA 20)
  bb_upper:  number | null // BB upper band
  bb_lower:  number | null // BB lower band
  ema9:      number | null // EMA 9
}

export interface SignalData {
  timestamp: number
  pattern:   string        // e.g. 'BULLISH_ENGULFING'
  action:    'BUY' | 'SELL'
  close:     number
  bb_basis:  number
  ema9:      number
  bb_upper:  number
  bb_lower:  number
}

export interface LiveStatus {
  price:      number
  change_abs: number
  change_pct: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Simulated Trade Types
// ─────────────────────────────────────────────────────────────────────────────

export interface Trade {
  type: 'LONG' | 'SHORT'
  qty: number
  entryPrice: number
  exitPrice: number
  entryTime: number
  exitTime: number
  pnl: number
  pnlPct: number
  exitReason: 'REVERSAL' | 'STOP LOSS' | 'TAKE PROFIT'
  balance: number
}

export interface ActivePosition {
  type: 'LONG' | 'SHORT'
  qty: number
  entryPrice: number
  entryTime: number
  slPrice: number
  tpPrice: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Indicator Customization Options
// ─────────────────────────────────────────────────────────────────────────────

export interface IndicatorSettings {
  showBB: boolean
  showEMA: boolean
  bbUpperColor: string
  bbBasisColor: string
  bbLowerColor: string
  ema9Color: string
}

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  showBB: true,
  showEMA: true,
  bbUpperColor: '#26c6da',
  bbBasisColor: '#2962ff',
  bbLowerColor: '#26c6da',
  ema9Color: '#ff9800',
}

// ─────────────────────────────────────────────────────────────────────────────
// Symbol catalog
// ─────────────────────────────────────────────────────────────────────────────

export type SymbolCategory = 'India' | 'US' | 'Crypto' | 'Commodities' | 'Forex'

export interface SymbolMeta {
  symbol:         string
  label:          string
  exchange:       string
  category:       SymbolCategory
  currencySymbol: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab state (one entry per open stock monitor)
// ─────────────────────────────────────────────────────────────────────────────

export interface TabState {
  id:         string
  meta:       SymbolMeta
  timeframe:  string
  price:      number | null
  changeAbs:  number | null
  changePct:  number | null
  connected:  boolean
  botActive:  boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Timeframes
// ─────────────────────────────────────────────────────────────────────────────

export const TIMEFRAMES = ['1m', '5m', '15m', '1h', '1d'] as const
export type Timeframe = typeof TIMEFRAMES[number]

export const TIMEFRAME_LABELS: Record<string, string> = {
  '1m':  '1m',
  '5m':  '5m',
  '15m': '15m',
  '1h':  '1H',
  '1d':  '1D',
}

// ─────────────────────────────────────────────────────────────────────────────
// WebSocket message wrapper
// ─────────────────────────────────────────────────────────────────────────────

export interface WsMessage {
  type: 'history' | 'candle' | 'signal' | 'price' | 'bot_status' | 'error'
  data: Record<string, unknown>
}

// ─────────────────────────────────────────────────────────────────────────────
// Default symbol list (matches backend — used as fallback if /api/symbols fails)
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_SYMBOLS: SymbolMeta[] = [
  // India
  { symbol: '^NSEI',         label: 'Nifty 50',            exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: '^BSESN',        label: 'Sensex',              exchange: 'BSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'RELIANCE.NS',   label: 'Reliance Industries', exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'TCS.NS',        label: 'Tata Consultancy',    exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'INFY.NS',       label: 'Infosys',             exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'HDFCBANK.NS',   label: 'HDFC Bank',           exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'ICICIBANK.NS',  label: 'ICICI Bank',          exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'WIPRO.NS',      label: 'Wipro',               exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'TATAMOTORS.NS', label: 'Tata Motors',         exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'BAJFINANCE.NS', label: 'Bajaj Finance',       exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  { symbol: 'SBIN.NS',       label: 'State Bank of India', exchange: 'NSE',    category: 'India',  currencySymbol: '₹' },
  // US
  { symbol: 'AAPL',          label: 'Apple',               exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'MSFT',          label: 'Microsoft',           exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'NVDA',          label: 'Nvidia',              exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'TSLA',          label: 'Tesla',               exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'GOOGL',         label: 'Alphabet',            exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'AMZN',          label: 'Amazon',              exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  { symbol: 'META',          label: 'Meta',                exchange: 'NASDAQ', category: 'US',     currencySymbol: '$' },
  // Crypto (24/7 — best for testing)
  { symbol: 'BTC-USD',       label: 'Bitcoin',             exchange: 'CRYPTO', category: 'Crypto', currencySymbol: '$' },
  { symbol: 'ETH-USD',       label: 'Ethereum',            exchange: 'CRYPTO', category: 'Crypto', currencySymbol: '$' },
  { symbol: 'SOL-USD',       label: 'Solana',              exchange: 'CRYPTO', category: 'Crypto', currencySymbol: '$' },
  // Commodities
  { symbol: 'GC=F',          label: 'Gold Futures (GC=F)',  exchange: 'COMEX',  category: 'Commodities', currencySymbol: '$' },
  { symbol: 'SI=F',          label: 'Silver Futures (SI=F)', exchange: 'COMEX',  category: 'Commodities', currencySymbol: '$' },
  // Forex / Spot Metals (OANDA-style via COMEX futures proxy — GC=F ≈ XAU/USD, SI=F ≈ XAG/USD)
  { symbol: 'GC=F',          label: 'XAU/USD (Gold)',        exchange: 'OANDA',  category: 'Forex',       currencySymbol: '$' },
  { symbol: 'SI=F',          label: 'XAG/USD (Silver)',      exchange: 'OANDA',  category: 'Forex',       currencySymbol: '$' },
]
