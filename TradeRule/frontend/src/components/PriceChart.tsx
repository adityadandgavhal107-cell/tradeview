import { useEffect, useRef } from 'react'
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  AreaSeries,
  createSeriesMarkers,
  CrosshairMode,
  ColorType,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type LineData,
  type AreaData,
  type UTCTimestamp,
  type SeriesMarker,
} from 'lightweight-charts'
import type { LiveCandleData, SignalData, IndicatorSettings } from '../types'

interface Props {
  candles: LiveCandleData[]
  signals: SignalData[]
  settings: IndicatorSettings
}

// Helper: raw unix number → UTCTimestamp
const ts = (unix: number) => unix as unknown as UTCTimestamp


export default function PriceChart({ candles, signals, settings }: Props) {
  const containerRef    = useRef<HTMLDivElement>(null)
  const chartRef        = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const bbBasisRef      = useRef<ISeriesApi<'Line'> | null>(null)
  const bbUpperRef      = useRef<ISeriesApi<'Line'> | null>(null)
  const bbLowerRef      = useRef<ISeriesApi<'Line'> | null>(null)
  const bbFillRef       = useRef<ISeriesApi<'Area'> | null>(null)
  const ema9Ref         = useRef<ISeriesApi<'Line'> | null>(null)
  const markersApiRef   = useRef<any>(null)
  const prevLenRef      = useRef(0)

  // ── Initialise chart once ──────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#131722' },
        textColor:  '#b2b5be',
        fontSize:   11,
        fontFamily: "'Inter', -apple-system, sans-serif",
      },
      grid: {
        vertLines: { color: '#1e2230' },
        horzLines: { color: '#1e2230' },
      },
      crosshair: {
        mode:     CrosshairMode.Normal,
        vertLine: {
          color: '#758696',
          width: 1,
          style: 1,
          labelBackgroundColor: '#2962ff',
        },
        horzLine: {
          color: '#758696',
          width: 1,
          style: 1,
          labelBackgroundColor: '#2962ff',
        },
      },
      rightPriceScale: {
        borderColor:  '#2a2e39',
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor:    '#2a2e39',
        timeVisible:    true,
        secondsVisible: false,
        barSpacing:     8,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale:  { mouseWheel: true, pinch: true },
    })

    // ── BB Channel Fill (Area between upper and lower) ──────────────────────
    // We render the upper band as an area series to get the fill effect
    const bbFill = chart.addSeries(AreaSeries, {
      topColor:         'rgba(41, 98, 255, 0.08)',
      bottomColor:      'rgba(41, 98, 255, 0.03)',
      lineColor:        'transparent',
      lineWidth:        1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible:          settings.showBB,
    })

    // ── BB Upper Band — thick, bright, highly visible ────────────────────────
    const bbUpper = chart.addSeries(LineSeries, {
      color:            '#26c6da',   // distinct teal-cyan for upper
      lineWidth:        2,
      title:            'BB Upper',
      priceLineVisible: false,
      lastValueVisible: true,
      lineStyle:        0,           // solid
      visible:          settings.showBB,
    })

    // ── BB Basis (middle) — dashed, semitransparent ──────────────────────────
    const bbBasis = chart.addSeries(LineSeries, {
      color:            '#2962ff99',
      lineWidth:        1,
      title:            'BB(20)',
      priceLineVisible: false,
      lastValueVisible: false,
      lineStyle:        2,           // dashed
      visible:          settings.showBB,
    })

    // ── BB Lower Band — thick, bright, distinct colour ───────────────────────
    const bbLower = chart.addSeries(LineSeries, {
      color:            '#26c6da',   // same teal-cyan as upper → symmetric look
      lineWidth:        2,
      title:            'BB Lower',
      priceLineVisible: false,
      lastValueVisible: true,
      lineStyle:        0,           // solid
      visible:          settings.showBB,
    })

    // ── EMA 9 ────────────────────────────────────────────────────────────────
    const ema9 = chart.addSeries(LineSeries, {
      color:            settings.ema9Color,
      lineWidth:        2,
      title:            'EMA(9)',
      priceLineVisible: false,
      lastValueVisible: true,
      visible:          settings.showEMA,
    })

    // ── Candlestick (on top) ─────────────────────────────────────────────────
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor:         '#26a69a',
      downColor:       '#ef5350',
      borderUpColor:   '#26a69a',
      borderDownColor: '#ef5350',
      wickUpColor:     '#26a69a',
      wickDownColor:   '#ef5350',
    })

    chartRef.current        = chart
    candleSeriesRef.current = candleSeries as unknown as ISeriesApi<'Candlestick'>
    bbFillRef.current       = bbFill       as unknown as ISeriesApi<'Area'>
    bbBasisRef.current      = bbBasis      as unknown as ISeriesApi<'Line'>
    bbUpperRef.current      = bbUpper      as unknown as ISeriesApi<'Line'>
    bbLowerRef.current      = bbLower      as unknown as ISeriesApi<'Line'>
    ema9Ref.current         = ema9         as unknown as ISeriesApi<'Line'>

    // Responsive resize
    const ro = new ResizeObserver(() => {
      const w = containerRef.current?.clientWidth ?? 0
      const h = containerRef.current?.clientHeight ?? 0
      if (w > 0 && h > 0) chart.applyOptions({ width: w, height: h })
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = candleSeriesRef.current = bbBasisRef.current =
        bbUpperRef.current = bbLowerRef.current = ema9Ref.current =
        bbFillRef.current = markersApiRef.current = null
      prevLenRef.current = 0
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Apply Settings ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!chartRef.current) return

    // Upper band: use user color but keep it vivid
    const upperColor = settings.bbUpperColor
    const lowerColor = settings.bbLowerColor

    bbUpperRef.current?.applyOptions({
      color:     upperColor,
      lineWidth: 3,
      visible:   settings.showBB,
    })
    bbBasisRef.current?.applyOptions({
      color:     settings.bbBasisColor + '99',
      lineWidth: 1,
      visible:   settings.showBB,
    })
    bbLowerRef.current?.applyOptions({
      color:     lowerColor,
      lineWidth: 3,
      visible:   settings.showBB,
    })
    bbFillRef.current?.applyOptions({
      topColor:    upperColor + '18',
      bottomColor: lowerColor + '06',
      visible:     settings.showBB,
    })
    ema9Ref.current?.applyOptions({
      color:     settings.ema9Color,
      lineWidth: 2,
      visible:   settings.showEMA,
    })
  }, [settings])

  // ── Candle data updates ────────────────────────────────────────────────────
  useEffect(() => {
    if (!candleSeriesRef.current) return

    const prevLen = prevLenRef.current
    const currLen = candles.length
    prevLenRef.current = currLen

    if (currLen === 0) {
      candleSeriesRef.current.setData([])
      bbFillRef.current?.setData([])
      bbBasisRef.current?.setData([])
      bbUpperRef.current?.setData([])
      bbLowerRef.current?.setData([])
      ema9Ref.current?.setData([])
      markersApiRef.current?.setMarkers([])
      return
    }

    const isBatch = prevLen === 0 || currLen - prevLen > 2

    if (isBatch) {
      // ── Full setData ──────────────────────────────────────────────────────
      const ohlc = candles.map(c => ({
        time:  ts(c.timestamp),
        open:  c.open,
        high:  c.high,
        low:   c.low,
        close: c.close,
      })) as CandlestickData[]
      candleSeriesRef.current.setData(ohlc)

      const basis = candles.filter(c => c.bb_basis != null).map(c => ({ time: ts(c.timestamp), value: c.bb_basis! })) as LineData[]
      const upper = candles.filter(c => c.bb_upper != null).map(c => ({ time: ts(c.timestamp), value: c.bb_upper! })) as LineData[]
      const lower = candles.filter(c => c.bb_lower != null).map(c => ({ time: ts(c.timestamp), value: c.bb_lower! })) as LineData[]
      const ema9d = candles.filter(c => c.ema9     != null).map(c => ({ time: ts(c.timestamp), value: c.ema9!     })) as LineData[]

      // Area fill uses upper band values (fills down to lower via area gradient)
      const fillData = candles.filter(c => c.bb_upper != null).map(c => ({
        time:  ts(c.timestamp),
        value: c.bb_upper!,
      })) as AreaData[]

      bbFillRef.current?.setData(fillData)
      bbBasisRef.current?.setData(basis)
      bbUpperRef.current?.setData(upper)
      bbLowerRef.current?.setData(lower)
      ema9Ref.current?.setData(ema9d)

      chartRef.current?.timeScale().fitContent()
    } else {
      // ── Incremental update ────────────────────────────────────────────────
      const c = candles[candles.length - 1]
      const t = ts(c.timestamp)

      candleSeriesRef.current.update({
        time: t, open: c.open, high: c.high, low: c.low, close: c.close,
      } as CandlestickData)

      if (c.bb_upper != null) {
        bbFillRef.current?.update({ time: t, value: c.bb_upper } as AreaData)
        bbUpperRef.current?.update({ time: t, value: c.bb_upper } as LineData)
      }
      if (c.bb_basis != null) bbBasisRef.current?.update({ time: t, value: c.bb_basis } as LineData)
      if (c.bb_lower != null) bbLowerRef.current?.update({ time: t, value: c.bb_lower } as LineData)
      if (c.ema9     != null) ema9Ref.current?.update({ time: t, value: c.ema9     } as LineData)

      chartRef.current?.timeScale().scrollToRealTime()
    }
  }, [candles])

  // ── Signal markers ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!candleSeriesRef.current) return

    if (signals.length === 0) {
      markersApiRef.current?.setMarkers([])
      return
    }

    // Deduplicate by timestamp (keep last per timestamp)
    const byTs = new Map<number, SignalData>()
    for (const sig of signals) byTs.set(sig.timestamp, sig)

    const markers: SeriesMarker<UTCTimestamp>[] = Array.from(byTs.values())
      .sort((a, b) => a.timestamp - b.timestamp)
      .map(sig => {
        const isBuy = sig.action === 'BUY'
        return {
          time:     ts(sig.timestamp),
          position: isBuy ? 'belowBar' : 'aboveBar',
          color:    isBuy ? '#26a69a' : '#ef5350',
          shape:    isBuy ? 'arrowUp' : 'arrowDown',
          text:     isBuy ? 'BUY' : 'SELL',
          size:     1,
        }
      })

    if (!markersApiRef.current) {
      markersApiRef.current = createSeriesMarkers(candleSeriesRef.current, markers)
    } else {
      markersApiRef.current.setMarkers(markers)
    }
  }, [signals])

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      {/* BB band legend overlaid top-left */}
      <div style={{
        position: 'absolute', top: 10, left: 10,
        display: 'flex', gap: 10, alignItems: 'center',
        pointerEvents: 'none', userSelect: 'none',
        fontSize: '0.65rem', fontFamily: "'JetBrains Mono', monospace",
      }}>
        {settings.showBB && (
          <>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 18, height: 2, background: '#26c6da', display: 'inline-block', borderRadius: 1 }} />
              <span style={{ color: '#26c6da', fontWeight: 600 }}>BB(20)</span>
            </span>
          </>
        )}
        {settings.showEMA && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 18, height: 2, background: settings.ema9Color, display: 'inline-block', borderRadius: 1 }} />
            <span style={{ color: settings.ema9Color, fontWeight: 600 }}>EMA(9)</span>
          </span>
        )}
      </div>

      {/* TradingView-style watermark */}
      <div style={{
        position: 'absolute', bottom: 28, left: 14,
        opacity: 0.1, pointerEvents: 'none', userSelect: 'none',
        display: 'flex', alignItems: 'center', gap: 6,
      }}>
        <span style={{ fontSize: '1rem', fontWeight: 800, letterSpacing: '-0.04em', color: '#d1d4dc' }}>
          ⚡ TradeRule
        </span>
      </div>
    </div>
  )
}
