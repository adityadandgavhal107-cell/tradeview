import { useState, useEffect, useRef, useCallback } from 'react'
import type { LiveCandleData, SignalData, LiveStatus } from '../types'

// ── State shape ──────────────────────────────────────────────────────────────

export interface LiveWsState {
  candles:      LiveCandleData[]
  signals:      SignalData[]
  status:       LiveStatus | null
  connected:    boolean
  botActive:    boolean
  error:        string | null
  initializing: boolean
}

export interface LiveWsControls {
  startBot: () => void
  stopBot:  () => void
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useLiveWs(
  symbol:    string,
  timeframe: string,
): [LiveWsState, LiveWsControls] {
  const [state, setState] = useState<LiveWsState>({
    candles:      [],
    signals:      [],
    status:       null,
    connected:    false,
    botActive:    false,
    error:        null,
    initializing: true,
  })

  const wsRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!symbol) return

    // Reset on new symbol / timeframe
    setState({
      candles:      [],
      signals:      [],
      status:       null,
      connected:    false,
      botActive:    false,
      error:        null,
      initializing: true,
    })

    const url = `ws://localhost:8000/ws/live?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}`
    const ws  = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () =>
      setState(s => ({ ...s, connected: true, error: null }))

    ws.onclose = () =>
      setState(s => ({ ...s, connected: false, initializing: false }))

    ws.onerror = () =>
      setState(s => ({
        ...s,
        error:        'Connection failed — is the backend running?',
        connected:    false,
        initializing: false,
      }))

    ws.onmessage = (e: MessageEvent) => {
      try {
        const msg = JSON.parse(e.data as string)

        switch (msg.type) {
          case 'history': {
            const d = msg.data as {
              candles:    LiveCandleData[]
              signals?:   SignalData[]
              price?:     number
              change_abs?: number
              change_pct?: number
            }
            setState(s => ({
              ...s,
              candles:      d.candles,
              signals:      d.signals ?? [],
              initializing: false,
              status: d.price != null
                ? { price: d.price, change_abs: d.change_abs ?? 0, change_pct: d.change_pct ?? 0 }
                : s.status,
            }))
            break
          }

          case 'candle': {
            const c = msg.data as LiveCandleData
            setState(s => {
              const prev = s.candles
              const last = prev[prev.length - 1]
              // Replace if same timestamp (update in-place), otherwise append
              if (last && last.timestamp === c.timestamp) {
                return { ...s, candles: [...prev.slice(0, -1), c] }
              }
              return { ...s, candles: [...prev, c] }
            })
            break
          }

          case 'signal': {
            const sig = msg.data as SignalData
            setState(s => ({ ...s, signals: [...s.signals, sig] }))
            break
          }

          case 'price': {
            const p = msg.data as LiveStatus
            setState(s => ({ ...s, status: p }))
            break
          }

          case 'bot_status': {
            const active = (msg.data as { active: boolean }).active
            setState(s => ({ ...s, botActive: active }))
            break
          }

          case 'error': {
            const message = (msg.data as { message: string }).message
            setState(s => ({ ...s, error: message, initializing: false }))
            break
          }
        }
      } catch {
        // ignore malformed frames
      }
    }

    return () => {
      ws.close()
      wsRef.current = null
    }
  }, [symbol, timeframe]) // eslint-disable-line react-hooks/exhaustive-deps

  const startBot = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ action: 'start_bot' }))
    setState(s => ({ ...s, botActive: true }))
  }, [])

  const stopBot = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ action: 'stop_bot' }))
    setState(s => ({ ...s, botActive: false }))
  }, [])

  return [state, { startBot, stopBot }]
}
