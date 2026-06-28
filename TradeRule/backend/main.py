"""
TradeRule — FastAPI Backend (Live Trading Mode)
================================================
Streams real market data from Yahoo Finance (via yfinance) to the
frontend via WebSocket.  Applies the confluence-filtered candlestick
pattern signal engine (BB SMA-20 + EMA-9) per connection.

Note on OANDA XAU/USD & XAG/USD:
  OANDA's proprietary spot forex feeds are not available via yfinance.
  We use COMEX GC=F (Gold Futures) and SI=F (Silver Futures) as highly
  correlated proxies — the price difference is typically < 0.1%.
  These are displayed as XAU/USD and XAG/USD in the UI.

Endpoints:
  GET  /api/symbols                  ← full symbol catalog
  WS   /ws/live?symbol=X&tf=Y       ← live data + signal stream
       client → server:
         {"action": "start_bot"}
         {"action": "stop_bot"}
       server → client message types:
         history   — bulk candle history on connect
         candle    — single new closed candle
         signal    — confluence signal (bot must be active)
         price     — periodic price / change update
         bot_status — acknowledges start/stop
         error     — something went wrong
"""

from __future__ import annotations

import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass

import pandas as pd
import yfinance as yf
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware

from confluence_engine import ConfluenceEngine

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("traderule")

# ──────────────────────────────────────────────────────────────────────────────
# SYMBOL CATALOG
# ──────────────────────────────────────────────────────────────────────────────

SYMBOLS: list[dict] = [
    # ── India (NSE) ───────────────────────────────────────────────────────────
    {"symbol": "^NSEI",         "label": "Nifty 50",            "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "^BSESN",        "label": "Sensex",              "exchange": "BSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "RELIANCE.NS",   "label": "Reliance Industries", "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "TCS.NS",        "label": "Tata Consultancy",    "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "INFY.NS",       "label": "Infosys",             "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "HDFCBANK.NS",   "label": "HDFC Bank",           "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "ICICIBANK.NS",  "label": "ICICI Bank",          "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "WIPRO.NS",      "label": "Wipro",               "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "TATAMOTORS.NS", "label": "Tata Motors",         "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "BAJFINANCE.NS", "label": "Bajaj Finance",       "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "ADANIPORTS.NS", "label": "Adani Ports",         "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    {"symbol": "SBIN.NS",       "label": "State Bank of India", "exchange": "NSE",     "category": "India",  "currencySymbol": "₹"},
    # ── US (NASDAQ / NYSE) ────────────────────────────────────────────────────
    {"symbol": "AAPL",          "label": "Apple",               "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "MSFT",          "label": "Microsoft",           "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "NVDA",          "label": "Nvidia",              "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "TSLA",          "label": "Tesla",               "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "GOOGL",         "label": "Alphabet (Google)",   "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "AMZN",          "label": "Amazon",              "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "META",          "label": "Meta Platforms",      "exchange": "NASDAQ",  "category": "US",     "currencySymbol": "$"},
    {"symbol": "JPM",           "label": "JPMorgan Chase",      "exchange": "NYSE",    "category": "US",     "currencySymbol": "$"},
    # ── Crypto (24/7 — great for testing outside market hours) ────────────────
    {"symbol": "BTC-USD",       "label": "Bitcoin",             "exchange": "CRYPTO",  "category": "Crypto", "currencySymbol": "$"},
    {"symbol": "ETH-USD",       "label": "Ethereum",            "exchange": "CRYPTO",  "category": "Crypto", "currencySymbol": "$"},
    {"symbol": "SOL-USD",       "label": "Solana",              "exchange": "CRYPTO",  "category": "Crypto", "currencySymbol": "$"},
    {"symbol": "BNB-USD",       "label": "BNB",                 "exchange": "CRYPTO",  "category": "Crypto", "currencySymbol": "$"},
    # ── Commodities (5 days a week — 23h/day) ─────────────────────────────────
    {"symbol": "GC=F",          "label": "Gold Futures (GC=F)", "exchange": "COMEX",   "category": "Commodities", "currencySymbol": "$"},
    {"symbol": "SI=F",          "label": "Silver Futures (SI=F)","exchange": "COMEX",   "category": "Commodities", "currencySymbol": "$"},
    # ── Forex / Spot Metals (OANDA-style — data via COMEX futures proxy) ────────
    # yfinance does not support OANDA spot feeds directly.
    # GC=F ≈ XAU/USD (Gold spot) with < 0.1% basis spread.
    # SI=F ≈ XAG/USD (Silver spot) with < 0.1% basis spread.
    {"symbol": "GC=F",          "label": "XAU/USD (Gold)",       "exchange": "OANDA",   "category": "Forex",       "currencySymbol": "$"},
    {"symbol": "SI=F",          "label": "XAG/USD (Silver)",     "exchange": "OANDA",   "category": "Forex",       "currencySymbol": "$"},
]

# ──────────────────────────────────────────────────────────────────────────────
# TIMEFRAME CONFIG
# ──────────────────────────────────────────────────────────────────────────────

TIMEFRAME_CONFIG: dict[str, dict] = {
    "1m":  {"interval": "1m",  "days_back": 1,   "poll_days": 1,  "poll_seconds": 45,  "label": "1m"},
    "5m":  {"interval": "5m",  "days_back": 5,   "poll_days": 1,  "poll_seconds": 60,  "label": "5m"},
    "15m": {"interval": "15m", "days_back": 7,   "poll_days": 2,  "poll_seconds": 120, "label": "15m"},
    "1h":  {"interval": "1h",  "days_back": 30,  "poll_days": 5,  "poll_seconds": 300, "label": "1H"},
    "1d":  {"interval": "1d",  "days_back": 365, "poll_days": 30, "poll_seconds": 600, "label": "1D"},
}

# ──────────────────────────────────────────────────────────────────────────────
# YFINANCE DATA HELPERS  (sync → run in thread pool)
# ──────────────────────────────────────────────────────────────────────────────

_executor = ThreadPoolExecutor(max_workers=8)


def _sync_fetch(symbol: str, interval: str, days_back: int) -> pd.DataFrame:
    """
    Fetch OHLCV data using explicit start/end dates.

    Using date ranges (instead of `period=`) fixes the yfinance bug where
    futures contracts (GC=F, SI=F) return empty data with the error
    "possibly delisted; no price data found" on short period strings.
    """
    import datetime
    end   = datetime.datetime.now(datetime.timezone.utc)
    start = end - datetime.timedelta(days=days_back + 1)  # +1 buffer for weekends

    ticker = yf.Ticker(symbol)
    df = ticker.history(
        start=start.strftime("%Y-%m-%d"),
        end=end.strftime("%Y-%m-%d"),
        interval=interval,
        auto_adjust=True,
        prepost=False,
    )

    # Retry with a wider window if still empty (e.g. commodity holiday)
    if df.empty and days_back < 365:
        wider_start = end - datetime.timedelta(days=days_back * 3 + 5)
        df = ticker.history(
            start=wider_start.strftime("%Y-%m-%d"),
            end=end.strftime("%Y-%m-%d"),
            interval=interval,
            auto_adjust=True,
            prepost=False,
        )
    return df


def _clean_df(df: pd.DataFrame, interval: str) -> pd.DataFrame:
    """
    Clean yfinance data artifacts where Low or High are filled with static daily limits/lows/highs.
    This is a known issue with yfinance commodity/futures data.
    """
    if df.empty:
        return df

    # Drop NaNs and invalid values
    df = df.dropna(subset=["Open", "High", "Low", "Close"])
    df = df[(df["Open"] > 0) & (df["High"] > 0) & (df["Low"] > 0) & (df["Close"] > 0)]
    if df.empty:
        return df

    df = df.copy()

    # Find repeated Low and High values that indicate static backfill limits
    low_counts = df["Low"].value_counts()
    repeated_lows = set(low_counts[low_counts > 3].index)

    high_counts = df["High"].value_counts()
    repeated_highs = set(high_counts[high_counts > 3].index)

    for idx, row in df.iterrows():
        o = float(row["Open"])
        h = float(row["High"])
        l = float(row["Low"])
        c = float(row["Close"])

        # 1. Clean Close if it's backfilled to a repeated Low limit
        if c in repeated_lows and abs(o - c) > (o * 0.002):
            c = o
            df.at[idx, "Close"] = c

        # 2. Clean Close if it's backfilled to a repeated High limit
        if c in repeated_highs and abs(o - c) > (o * 0.002):
            c = o
            df.at[idx, "Close"] = c

        # 3. Clean Open if it's backfilled to a repeated Low limit
        if o in repeated_lows and abs(o - c) > (c * 0.002):
            o = c
            df.at[idx, "Open"] = o

        # 4. Clean Open if it's backfilled to a repeated High limit
        if o in repeated_highs and abs(o - c) > (c * 0.002):
            o = c
            df.at[idx, "Open"] = o

        # 5. Clean Low if it's backfilled to a repeated Low limit
        min_body = min(o, c)
        if l in repeated_lows and (min_body - l) > (min_body * 0.002):
            df.at[idx, "Low"] = round(min_body - (min_body * 0.0005), 4)

        # 6. Clean High if it's backfilled to a repeated High limit
        max_body = max(o, c)
        if h in repeated_highs and (h - max_body) > (max_body * 0.002):
            df.at[idx, "High"] = round(max_body + (max_body * 0.0005), 4)

    return df


async def _fetch_df(symbol: str, interval: str, days_back: int) -> pd.DataFrame:
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_executor, _sync_fetch, symbol, interval, days_back)


def _to_unix(ts: pd.Timestamp) -> int:
    """Convert any pandas Timestamp (tz-aware or naive) to UTC Unix seconds."""
    try:
        return int(ts.timestamp())
    except Exception:
        return int(pd.Timestamp(ts).timestamp())


def _df_to_candles(df: pd.DataFrame, engine: ConfluenceEngine) -> tuple[list[dict], list[dict]]:
    """
    Convert a OHLCV DataFrame to a list of candle dicts, running each
    completed row through the ConfluenceEngine to warm up the indicator state.
    Also collects any signals generated during this history processing.
    Returns (candles, signals).
    """
    # Clean data to avoid NaNs or 0 prices
    df = df.dropna(subset=["Open", "High", "Low", "Close"])
    df = df[(df["Open"] > 0) & (df["High"] > 0) & (df["Low"] > 0) & (df["Close"] > 0)]
    
    candles: list[dict] = []
    signals: list[dict] = []
    
    if df.empty:
        return candles, signals
        
    # We treat all rows except the last one as closed
    closed_df = df.iloc[:-1]
    forming_row = df.iloc[-1]
    
    for ts, row in closed_df.iterrows():
        o = float(row["Open"])
        h = float(row["High"])
        l = float(row["Low"])
        c = float(row["Close"])
        v = int(row.get("Volume", 0) or 0)
        unix_ts = _to_unix(ts)

        sig = engine.process(o, h, l, c)
        indics = engine.get_indicators()

        candles.append({
            "timestamp": unix_ts,
            "open":      round(o, 4),
            "high":      round(h, 4),
            "low":       round(l, 4),
            "close":     round(c, 4),
            "volume":    v,
            **indics,
        })

        if sig is not None:
            signals.append({
                "timestamp": unix_ts,
                "pattern":   sig.pattern,
                "action":    sig.action,
                "close":     sig.close,
                "bb_basis":  sig.bb_basis,
                "ema9":      sig.ema9,
                "bb_upper":  sig.bb_upper,
                "bb_lower":  sig.bb_lower,
            })
            
    # For the last candle (forming), we do not process it through the engine yet
    o = float(forming_row["Open"])
    h = float(forming_row["High"])
    l = float(forming_row["Low"])
    c = float(forming_row["Close"])
    v = int(forming_row.get("Volume", 0) or 0)
    unix_ts = _to_unix(df.index[-1])
    
    indics = engine.get_indicators()
    candles.append({
        "timestamp": unix_ts,
        "open":      round(o, 4),
        "high":      round(h, 4),
        "low":       round(l, 4),
        "close":     round(c, 4),
        "volume":    v,
        **indics,
    })
    
    return candles, signals


# ──────────────────────────────────────────────────────────────────────────────
# FASTAPI APP
# ──────────────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    yield


app = FastAPI(title="TradeRule Live API", version="2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── REST endpoints ────────────────────────────────────────────────────────────

@app.get("/api/symbols")
async def get_symbols():
    """Return the full symbol catalog."""
    return {"symbols": SYMBOLS}


@app.get("/api/timeframes")
async def get_timeframes():
    return {"timeframes": list(TIMEFRAME_CONFIG.keys())}


# ── WebSocket endpoint ────────────────────────────────────────────────────────

@app.websocket("/ws/live")
async def live_ws(
    ws: WebSocket,
    symbol: str = Query(...),
    tf:     str = Query("5m"),
):
    await ws.accept()
    log.info(f"WS connect: {symbol} @ {tf}")

    cfg = TIMEFRAME_CONFIG.get(tf, TIMEFRAME_CONFIG["5m"])
    engine   = ConfluenceEngine()
    state    = {"bot_active": False, "running": True, "last_ts": None}

    async def send(msg: dict) -> None:
        try:
            await ws.send_text(json.dumps(msg, default=str))
        except Exception:
            pass

    # ── 1. Fetch bulk history and send ───────────────────────────────────────
    try:
        df = await _fetch_df(symbol, cfg["interval"], cfg["days_back"])
        if df.empty:
            await send({"type": "error", "data": {
                "message": f"No data found for '{symbol}'. "
                           "Check the symbol name (e.g. RELIANCE.NS for Indian stocks)."
            }})
            return

        # Clean yfinance bad data artifacts
        df = _clean_df(df, cfg["interval"])

        # Warm up the engine and chart with up to 1500 historical candles (e.g. 5+ days)
        df = df.iloc[-1500:]
        candles, hist_signals = _df_to_candles(df, engine)      # also warms up engine

        if candles:
            if len(candles) >= 2:
                state["last_ts"] = candles[-2]["timestamp"]
            else:
                state["last_ts"] = candles[0]["timestamp"]
            last_close  = candles[-1]["close"]
            first_close = candles[0]["close"]
            change_abs  = round(last_close - first_close, 4)
            change_pct  = round((change_abs / first_close) * 100, 2) if first_close else 0.0

            await send({
                "type": "history",
                "data": {
                    "candles":    candles,
                    "signals":    hist_signals,
                    "price":      last_close,
                    "change_abs": change_abs,
                    "change_pct": change_pct,
                    "symbol":     symbol,
                    "timeframe":  tf,
                },
            })

    except Exception as exc:
        log.exception(f"History fetch failed for {symbol}")
        await send({"type": "error", "data": {"message": f"Failed to load data: {exc}"}})
        return

    # ── 2. Background poller task ─────────────────────────────────────────────
    async def poller() -> None:
        while state["running"]:
            await asyncio.sleep(cfg["poll_seconds"])
            if not state["running"]:
                break
            try:
                df = await _fetch_df(symbol, cfg["interval"], cfg["poll_days"])
                if df.empty:
                    continue

                # Clean yfinance bad data artifacts
                df = _clean_df(df, cfg["interval"])
                if df.empty:
                    continue

                # The last row is forming
                closed_df = df.iloc[:-1]
                forming_row = df.iloc[-1] if not df.empty else None

                # 1. Process any new closed candles
                for ts, row in closed_df.iterrows():
                    unix_ts = _to_unix(ts)
                    if state["last_ts"] is None or unix_ts > state["last_ts"]:
                        o = float(row["Open"])
                        h = float(row["High"])
                        l = float(row["Low"])
                        c = float(row["Close"])
                        v = int(row.get("Volume", 0) or 0)

                        sig    = engine.process(o, h, l, c)
                        indics = engine.get_indicators()

                        candle_payload = {
                            "timestamp": unix_ts,
                            "open":      round(o, 4),
                            "high":      round(h, 4),
                            "low":       round(l, 4),
                            "close":     round(c, 4),
                            "volume":    v,
                            **indics,
                        }
                        await send({"type": "candle", "data": candle_payload})

                        # Emit signal only when bot is armed and confluence fires
                        if state["bot_active"] and sig is not None:
                            await send({
                                "type": "signal",
                                "data": {
                                    "timestamp": unix_ts,
                                    "pattern":   sig.pattern,
                                    "action":    sig.action,
                                    "close":     sig.close,
                                    "bb_basis":  sig.bb_basis,
                                    "ema9":      sig.ema9,
                                    "bb_upper":  sig.bb_upper,
                                    "bb_lower":  sig.bb_lower,
                                },
                            })
                        state["last_ts"] = unix_ts

                # 2. Process and send the forming candle (last row)
                if forming_row is not None:
                    unix_ts = _to_unix(df.index[-1])
                    if state["last_ts"] is None or unix_ts >= state["last_ts"]:
                        o = float(forming_row["Open"])
                        h = float(forming_row["High"])
                        l = float(forming_row["Low"])
                        c = float(forming_row["Close"])
                        v = int(forming_row.get("Volume", 0) or 0)

                        indics = engine.get_indicators()

                        candle_payload = {
                            "timestamp": unix_ts,
                            "open":      round(o, 4),
                            "high":      round(h, 4),
                            "low":       round(l, 4),
                            "close":     round(c, 4),
                            "volume":    v,
                            **indics,
                        }
                        await send({"type": "candle", "data": candle_payload})

                # Price ticker update (always, even when no new candle)
                last_close  = float(df["Close"].iloc[-1])
                first_close = float(df["Close"].iloc[0])
                change_abs  = round(last_close - first_close, 4)
                change_pct  = round((change_abs / first_close) * 100, 2) if first_close else 0.0
                await send({
                    "type": "price",
                    "data": {
                        "price":      round(last_close, 4),
                        "change_abs": change_abs,
                        "change_pct": change_pct,
                    },
                })

            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.warning(f"Poller error [{symbol}]: {exc}")

    poll_task = asyncio.create_task(poller())

    # ── 3. Command listener (main coroutine) ──────────────────────────────────
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg    = json.loads(raw)
                action = msg.get("action", "")

                if action == "start_bot":
                    state["bot_active"] = True
                    await send({"type": "bot_status", "data": {"active": True}})
                    log.info(f"Bot STARTED: {symbol}")

                elif action == "stop_bot":
                    state["bot_active"] = False
                    await send({"type": "bot_status", "data": {"active": False}})
                    log.info(f"Bot STOPPED: {symbol}")

            except json.JSONDecodeError:
                pass

    except WebSocketDisconnect:
        log.info(f"WS disconnect: {symbol}")
    except Exception as exc:
        log.warning(f"WS error [{symbol}]: {exc}")
    finally:
        state["running"] = False
        poll_task.cancel()
        try:
            await poll_task
        except asyncio.CancelledError:
            pass
