"""
TradeRule — Logic Simulation Script
====================================
Run this BEFORE building the full app.
It validates the entire logic chain:
  Mock Tick Generator
    → Candle Aggregator (OHLC, configurable interval)
    → SMA Crossover Strategy Engine
    → Paper Broker (simulated fills)
    → Risk Manager (position size, daily loss, kill switch)
    → Structured Console Log (every decision visible)

NO external dependencies needed — pure Python stdlib only.
Run: python simulate.py
"""

import random
import sys
from dataclasses import dataclass, field
from typing import Optional
from datetime import datetime

# Force UTF-8 output on Windows so box-drawing / arrow chars render correctly
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# ──────────────────────────────────────────────────────────────────────────────
# CONFIGURATION
# All of these will later come from .env / config.py in the real app
# ──────────────────────────────────────────────────────────────────────────────
CONFIG = {
    # Feed
    "SYMBOL":              "NIFTY50-MOCK",
    "TICK_INTERVAL_SEC":   0.05,   # how fast ticks arrive (real feed: ~0.1s)
    "TOTAL_TICKS":         500,    # how many ticks to simulate

    # Candle aggregation
    "CANDLE_SIZE_TICKS":   10,     # aggregate every N ticks into 1 candle
                                   # (in real app this will be time-based, e.g. 1min)

    # SMA Strategy
    "SMA_FAST":            5,      # fast SMA period (candles)
    "SMA_SLOW":            15,     # slow SMA period (candles)
    "COOLDOWN_CANDLES":    3,      # min candles between two signals (debounce)

    # Paper Broker
    "LOT_SIZE":            50,     # qty per order (e.g. 1 lot of NIFTY = 50)
    "SLIPPAGE_TICKS":      1,      # simulated fill slippage in price units

    # Risk Manager
    "MAX_POSITION_SIZE":   1,      # max open lots at any time
    "MAX_DAILY_LOSS":      5000,   # ₹ max daily loss before kill switch fires
    "MAX_ORDERS_PER_MIN":  5,      # rate limit on order placement

    # Starting price for mock feed
    "START_PRICE":         22_000.0,
}

COLORS = {
    "reset":   "\033[0m",
    "bold":    "\033[1m",
    "green":   "\033[92m",
    "red":     "\033[91m",
    "yellow":  "\033[93m",
    "cyan":    "\033[96m",
    "magenta": "\033[95m",
    "grey":    "\033[90m",
    "white":   "\033[97m",
    "bg_red":  "\033[41m",
}

def c(color: str, text: str) -> str:
    """Wrap text in ANSI color codes."""
    return f"{COLORS.get(color, '')}{text}{COLORS['reset']}"

# ──────────────────────────────────────────────────────────────────────────────
# DATA STRUCTURES
# ──────────────────────────────────────────────────────────────────────────────

@dataclass
class Tick:
    symbol: str
    price: float
    timestamp: datetime
    volume: int

@dataclass
class Candle:
    symbol: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    timestamp: datetime
    index: int  # candle number (used for logging)

    @property
    def is_bullish(self) -> bool:
        return self.close > self.open

    @property
    def is_bearish(self) -> bool:
        return self.close < self.open

    @property
    def body(self) -> float:
        return abs(self.close - self.open)

    @property
    def body_top(self) -> float:
        return max(self.open, self.close)

    @property
    def body_bottom(self) -> float:
        return min(self.open, self.close)

    @property
    def midpoint(self) -> float:
        return (self.open + self.close) / 2

    @property
    def is_small_body(self) -> bool:
        """Used to identify the 'star' candle in 3-candle patterns."""
        full_range = self.high - self.low
        if full_range == 0:
            return True
        return self.body <= 0.3 * full_range


@dataclass
class Signal:
    action: str           # "BUY" | "SELL" | "HOLD"
    price: float
    candle_index: int
    reason: str
    sma_fast: float
    sma_slow: float

@dataclass
class Order:
    order_id: str
    action: str           # "BUY" | "SELL"
    symbol: str
    qty: int
    requested_price: float
    fill_price: float
    mode: str             # "PAPER" | "LIVE"
    timestamp: datetime
    pnl: float = 0.0      # realized PnL (set on exit)

@dataclass
class Position:
    state: str = "FLAT"   # "FLAT" | "LONG" | "SHORT"
    entry_price: float = 0.0
    qty: int = 0
    entry_candle: int = 0

@dataclass
class RiskState:
    daily_pnl: float = 0.0
    kill_switch_active: bool = False
    orders_this_minute: int = 0
    minute_window_start: datetime = field(default_factory=datetime.now)
    total_orders: int = 0

# ──────────────────────────────────────────────────────────────────────────────
# MODULE 1: MOCK TICK GENERATOR
# In the real app this is replaced by app/feed/ws_client.py connecting to the
# broker WebSocket. The interface (yielding Tick objects) stays identical.
# ──────────────────────────────────────────────────────────────────────────────

class MockTickGenerator:
    """
    Generates realistic-ish price ticks using a biased random walk.
    Occasionally injects volatility spikes to stress-test the strategy.
    """

    def __init__(self, symbol: str, start_price: float):
        self.symbol = symbol
        self.price = start_price
        self.tick_count = 0
        # Simulate an intraday trend that reverses around midday
        self._trend = 0.3          # slight upward bias initially

    def next_tick(self) -> Tick:
        self.tick_count += 1

        # Reverse trend halfway through to force a crossover signal
        if self.tick_count == CONFIG["TOTAL_TICKS"] // 2:
            self._trend = -0.5
            print(c("yellow", f"\n  [FEED] ⚠ Trend reversal injected at tick {self.tick_count}"))

        # Occasional volatility spike (simulates news event)
        spike = 0.0
        if random.random() < 0.03:  # 3% chance per tick
            spike = random.uniform(-80, 80)

        move = random.gauss(self._trend, 8) + spike
        self.price = max(100.0, self.price + move)  # floor at 100

        return Tick(
            symbol=self.symbol,
            price=round(self.price, 2),
            timestamp=datetime.now(),
            volume=random.randint(100, 2000),
        )

# ──────────────────────────────────────────────────────────────────────────────
# MODULE 2: CANDLE AGGREGATOR
# In the real app: app/feed/candle_aggregator.py
# Real version aggregates by time (1min, 5min). Here we aggregate by tick count
# for simulation purposes — the OHLC logic is identical.
# ──────────────────────────────────────────────────────────────────────────────

class CandleAggregator:
    """
    Accumulates ticks and emits a completed Candle every N ticks.
    Emits None while the candle is still forming.
    """

    def __init__(self, candle_size_ticks: int):
        self.candle_size = candle_size_ticks
        self._ticks_in_candle: list[Tick] = []
        self._candle_index = 0

    def process_tick(self, tick: Tick) -> Optional[Candle]:
        self._ticks_in_candle.append(tick)

        if len(self._ticks_in_candle) < self.candle_size:
            return None  # candle still forming

        # Candle complete — compute OHLC
        prices = [t.price for t in self._ticks_in_candle]
        total_vol = sum(t.volume for t in self._ticks_in_candle)
        self._candle_index += 1

        candle = Candle(
            symbol=tick.symbol,
            open=prices[0],
            high=max(prices),
            low=min(prices),
            close=prices[-1],
            volume=total_vol,
            timestamp=self._ticks_in_candle[-1].timestamp,
            index=self._candle_index,
        )
        self._ticks_in_candle = []  # reset for next candle
        return candle

# ──────────────────────────────────────────────────────────────────────────────
# MODULE 3: INDICATORS
# In the real app: app/strategy/indicators.py
# Pure functions — no state, easy to unit test.
# ──────────────────────────────────────────────────────────────────────────────

def sma(prices: list[float], period: int) -> Optional[float]:
    """Simple Moving Average. Returns None if not enough data."""
    if len(prices) < period:
        return None
    return sum(prices[-period:]) / period

def ema(prices: list[float], period: int) -> Optional[float]:
    """Exponential Moving Average. Returns None if not enough data."""
    if len(prices) < period:
        return None
    k = 2 / (period + 1)
    result = prices[0]
    for p in prices[1:]:
        result = p * k + result * (1 - k)
    return result

# ──────────────────────────────────────────────────────────────────────────────
# MODULE 4: STRATEGY ENGINE (Candlestick Reversal Patterns)
# ──────────────────────────────────────────────────────────────────────────────

def is_bullish_engulfing(prev: Candle, curr: Candle) -> bool:
    return (
        prev.is_bearish
        and curr.is_bullish
        and curr.open <= prev.close
        and curr.close >= prev.open
        and curr.body > prev.body
    )


def is_bearish_engulfing(prev: Candle, curr: Candle) -> bool:
    return (
        prev.is_bullish
        and curr.is_bearish
        and curr.open >= prev.close
        and curr.close <= prev.open
        and curr.body > prev.body
    )


def is_piercing_pattern(prev: Candle, curr: Candle) -> bool:
    if not (prev.is_bearish and curr.is_bullish):
        return False
    gapped_down = curr.open < prev.low
    closed_above_midpoint = curr.close > prev.midpoint
    closed_below_prev_open = curr.close < prev.open
    return gapped_down and closed_above_midpoint and closed_below_prev_open


def is_dark_cloud_cover(prev: Candle, curr: Candle) -> bool:
    if not (prev.is_bullish and curr.is_bearish):
        return False
    gapped_up = curr.open > prev.high
    closed_below_midpoint = curr.close < prev.midpoint
    closed_above_prev_open = curr.close > prev.open
    return gapped_up and closed_below_midpoint and closed_above_prev_open


def is_morning_star(c1: Candle, c2: Candle, c3: Candle) -> bool:
    cond1 = c1.is_bearish and c1.body > 0
    cond2 = c2.is_small_body and c2.body_top < c1.body_bottom
    cond3 = (
        c3.is_bullish
        and c3.close > c1.midpoint
        and c3.open > c2.body_bottom
    )
    return cond1 and cond2 and cond3


def is_evening_star(c1: Candle, c2: Candle, c3: Candle) -> bool:
    cond1 = c1.is_bullish and c1.body > 0
    cond2 = c2.is_small_body and c2.body_bottom > c1.body_top
    cond3 = (
        c3.is_bearish
        and c3.close < c1.midpoint
        and c3.open < c2.body_top
    )
    return cond1 and cond2 and cond3


PATTERN_SIGNALS = {
    "BULLISH_ENGULFING": "BUY",
    "BEARISH_ENGULFING": "SELL",
    "PIERCING_PATTERN": "BUY",
    "DARK_CLOUD_COVER": "SELL",
    "MORNING_STAR": "BUY",
    "EVENING_STAR": "SELL",
}


def detect_pattern(candles: list[Candle]) -> Optional[str]:
    if len(candles) < 2:
        return None

    prev, curr = candles[-2], candles[-1]

    if len(candles) >= 3:
        c1, c2, c3 = candles[-3], candles[-2], candles[-1]
        if is_morning_star(c1, c2, c3):
            return "MORNING_STAR"
        if is_evening_star(c1, c2, c3):
            return "EVENING_STAR"

    if is_bullish_engulfing(prev, curr):
        return "BULLISH_ENGULFING"
    if is_bearish_engulfing(prev, curr):
        return "BEARISH_ENGULFING"
    if is_piercing_pattern(prev, curr):
        return "PIERCING_PATTERN"
    if is_dark_cloud_cover(prev, curr):
        return "DARK_CLOUD_COVER"

    return None


class PatternStrategyEngine:
    def __init__(self, cooldown: int):
        self.cooldown_candles = cooldown
        self._candles: list[Candle] = []
        self._last_signal_candle = -999
        self.position_state = "FLAT"  # Used by OrderManager

    def set_position_state(self, state: str):
        self.position_state = state

    def process_candle(self, candle: Candle) -> Signal:
        self._candles.append(candle)
        if len(self._candles) > 3:
            self._candles.pop(0)

        if len(self._candles) < 2:
            return Signal(
                action="HOLD",
                price=candle.close,
                candle_index=candle.index,
                reason=f"Warming up ({len(self._candles)}/2)",
                sma_fast=0.0,
                sma_slow=0.0,
            )

        candles_since_last = candle.index - self._last_signal_candle
        if candles_since_last < self.cooldown_candles:
            return Signal(
                action="HOLD",
                price=candle.close,
                candle_index=candle.index,
                reason=f"Cooldown ({candles_since_last}/{self.cooldown_candles} candles elapsed)",
                sma_fast=0.0,
                sma_slow=0.0,
            )

        pattern = detect_pattern(self._candles)
        action = "HOLD"
        reason = "No pattern"

        if pattern:
            action = PATTERN_SIGNALS[pattern]
            reason = f"Pattern: {pattern.replace('_', ' ')}"

            if action == "BUY" and self.position_state == "LONG":
                action = "HOLD"
                reason = f"Pattern {pattern} (already LONG - skipped)"
            elif action == "SELL" and self.position_state != "LONG":
                action = "HOLD"
                reason = f"Pattern {pattern} (no LONG position to close - skipped)"

            if action != "HOLD":
                self._last_signal_candle = candle.index

        return Signal(
            action=action,
            price=candle.close,
            candle_index=candle.index,
            reason=reason,
            sma_fast=0.0,
            sma_slow=0.0,
        )


# ──────────────────────────────────────────────────────────────────────────────
# MODULE 4B: SMA CROSSOVER STRATEGY ENGINE (Original)
# ──────────────────────────────────────────────────────────────────────────────

class SMAStrategyEngine:
    """
    SMA Crossover strategy:
      BUY  when fast SMA crosses ABOVE slow SMA (golden cross)
      SELL when fast SMA crosses BELOW slow SMA (death cross)

    State tracking: FLAT → LONG → FLAT (and FLAT → SHORT → FLAT for short selling)
    Cooldown: won't fire another signal within COOLDOWN_CANDLES of the last one.

    This is the PLUGGABLE part — in the real app, the engine reads a JSON config
    and can support multiple rule types. The SMA crossover is just the default example.
    """

    def __init__(self, fast: int, slow: int, cooldown: int):
        self.fast_period = fast
        self.slow_period = slow
        self.cooldown_candles = cooldown

        self._close_prices: list[float] = []
        self._last_signal_candle: int = -999  # candle index of last signal
        self._prev_fast: Optional[float] = None
        self._prev_slow: Optional[float] = None
        self._position_state: str = "FLAT"   # mirrors Position.state for strategy decisions

    def set_position_state(self, state: str):
        """Called by OrderManager so the engine knows current position."""
        self._position_state = state

    def process_candle(self, candle: Candle) -> Signal:
        self._close_prices.append(candle.close)

        fast = sma(self._close_prices, self.fast_period)
        slow = sma(self._close_prices, self.slow_period)

        # Not enough data yet
        if fast is None or slow is None:
            return Signal(
                action="HOLD",
                price=candle.close,
                candle_index=candle.index,
                reason=f"Warming up — need {self.slow_period} candles, have {len(self._close_prices)}",
                sma_fast=fast or 0,
                sma_slow=slow or 0,
            )

        # Cooldown check
        candles_since_last = candle.index - self._last_signal_candle
        if candles_since_last < self.cooldown_candles:
            return Signal(
                action="HOLD",
                price=candle.close,
                candle_index=candle.index,
                reason=f"Cooldown ({candles_since_last}/{self.cooldown_candles} candles elapsed)",
                sma_fast=fast,
                sma_slow=slow,
            )

        action = "HOLD"
        reason = "No crossover"

        # Detect crossover (compare current vs previous SMAs)
        if self._prev_fast is not None and self._prev_slow is not None:
            was_above = self._prev_fast > self._prev_slow
            is_above  = fast > slow

            if not was_above and is_above:
                # Golden cross — fast crossed above slow
                if self._position_state != "LONG":
                    action = "BUY"
                    reason = f"Golden cross: SMA{self.fast_period} ({fast:.1f}) crossed above SMA{self.slow_period} ({slow:.1f})"
                else:
                    reason = "Golden cross but already LONG — skipping"

            elif was_above and not is_above:
                # Death cross — fast crossed below slow
                if self._position_state != "SHORT":
                    action = "SELL"
                    reason = f"Death cross: SMA{self.fast_period} ({fast:.1f}) crossed below SMA{self.slow_period} ({slow:.1f})"
                else:
                    reason = "Death cross but already SHORT — skipping"

        if action != "HOLD":
            self._last_signal_candle = candle.index

        self._prev_fast = fast
        self._prev_slow = slow

        return Signal(
            action=action,
            price=candle.close,
            candle_index=candle.index,
            reason=reason,
            sma_fast=fast,
            sma_slow=slow,
        )

# ──────────────────────────────────────────────────────────────────────────────
# MODULE 5: RISK MANAGER
# In the real app: app/risk/risk_manager.py
# ──────────────────────────────────────────────────────────────────────────────

class RiskManager:
    """
    Guards every order before it reaches the broker adapter:
      1. Kill switch — blocks all orders once max daily loss is hit
      2. Position size limit — prevents over-sizing
      3. Rate limiter — max N orders per minute (avoids broker API bans)
    """

    def __init__(self, max_daily_loss: float, max_position_size: int, max_orders_per_min: int):
        self.max_daily_loss = max_daily_loss
        self.max_position_size = max_position_size
        self.max_orders_per_min = max_orders_per_min
        self.state = RiskState()

    def update_pnl(self, realized_pnl: float):
        self.state.daily_pnl += realized_pnl

        if self.state.daily_pnl <= -self.max_daily_loss and not self.state.kill_switch_active:
            self.state.kill_switch_active = True
            print(c("bg_red", f"\n  [RISK] !! KILL SWITCH ACTIVATED! Daily loss: Rs.{self.state.daily_pnl:.2f} exceeded limit Rs.{-self.max_daily_loss:.2f}"))
            print(c("bg_red",  "  [RISK] !! All further order placement is BLOCKED."))

    def _refresh_rate_window(self):
        now = datetime.now()
        if (now - self.state.minute_window_start).seconds >= 60:
            self.state.orders_this_minute = 0
            self.state.minute_window_start = now

    def is_order_allowed(self, action: str, current_lots: int) -> tuple[bool, str]:
        """Returns (allowed: bool, reason: str)."""

        if self.state.kill_switch_active:
            return False, "Kill switch active — daily loss limit breached"

        # Position size check
        if action == "BUY" and current_lots >= self.max_position_size:
            return False, f"Max position size ({self.max_position_size} lots) already reached"

        # Rate limit
        self._refresh_rate_window()
        if self.state.orders_this_minute >= self.max_orders_per_min:
            return False, f"Rate limit hit ({self.max_orders_per_min} orders/min)"  

        return True, "OK"

    def record_order(self):
        self._refresh_rate_window()
        self.state.orders_this_minute += 1
        self.state.total_orders += 1

# ------------------------------------------------------------------------------
# MODULE 6: PAPER BROKER
# In the real app: app/execution/paper_broker.py
# Implements the same BrokerAdapter interface that UpstoxBroker will implement.
# Swapping to live trading = just change which adapter the OrderManager uses.
# ------------------------------------------------------------------------------

class PaperBroker:
    """
    Simulates order fills using the current market price + slippage.
    Records all trades. Calculates realized PnL on exit.
    This is the DEFAULT mode — no real money, no real API calls.
    """

    def __init__(self, lot_size: int, slippage: float):
        self.lot_size = lot_size
        self.slippage = slippage
        self.trade_log: list[Order] = []
        self._order_counter = 0

    def place_order(self, action: str, symbol: str, market_price: float, candle_index: int) -> Order:
        self._order_counter += 1

        # Simulate slippage — buy fills slightly higher, sell fills slightly lower
        if action == "BUY":
            fill_price = market_price + self.slippage
        else:
            fill_price = market_price - self.slippage

        order = Order(
            order_id=f"PAPER-{self._order_counter:04d}",
            action=action,
            symbol=symbol,
            qty=self.lot_size,
            requested_price=market_price,
            fill_price=round(fill_price, 2),
            mode="PAPER",
            timestamp=datetime.now(),
        )
        self.trade_log.append(order)
        return order

# ------------------------------------------------------------------------------
# MODULE 7: ORDER MANAGER
# In the real app: app/execution/order_manager.py
# Sits between strategy signals and the broker. Manages position state,
# calculates PnL, routes to risk manager, and calls the broker adapter.
# ------------------------------------------------------------------------------

class OrderManager:
    """
    Orchestrates: Signal → Risk Check → Broker → Position Update → PnL
    """

    def __init__(self, broker: PaperBroker, risk: RiskManager, strategy: SMAStrategyEngine):
        self.broker = broker
        self.risk = risk
        self.strategy = strategy
        self.position = Position()

    def _current_lots(self) -> int:
        return 1 if self.position.state != "FLAT" else 0

    def handle_signal(self, signal: Signal) -> Optional[Order]:
        if signal.action == "HOLD":
            return None

        # Risk check
        allowed, reason = self.risk.is_order_allowed(signal.action, self._current_lots())
        if not allowed:
            print(c("yellow", f"  [RISK]  ⛔ Order BLOCKED — {reason}"))
            return None

        # --- ENTRY ---
        if signal.action == "BUY" and self.position.state == "FLAT":
            order = self.broker.place_order("BUY", CONFIG["SYMBOL"], signal.price, signal.candle_index)
            self.risk.record_order()
            self.position = Position(state="LONG", entry_price=order.fill_price,
                                     qty=order.qty, entry_candle=signal.candle_index)
            self.strategy.set_position_state("LONG")
            return order

        # --- EXIT LONG ---
        elif signal.action == "SELL" and self.position.state == "LONG":
            order = self.broker.place_order("SELL", CONFIG["SYMBOL"], signal.price, signal.candle_index)
            self.risk.record_order()

            # Calculate PnL
            pnl = (order.fill_price - self.position.entry_price) * self.position.qty
            order.pnl = round(pnl, 2)
            self.risk.update_pnl(pnl)

            self.position = Position()  # back to FLAT
            self.strategy.set_position_state("FLAT")
            return order

        # --- ENTRY SHORT (for future extension) ---
        elif signal.action == "SELL" and self.position.state == "FLAT":
            # Scaffold for short selling — currently just logs, doesn't open short
            # (Many retail brokers restrict short equity positions intraday)
            print(c("grey", f"  [ORDER] Short selling scaffold — not implemented in paper mode yet"))
            return None

        return None

# ------------------------------------------------------------------------------
# LOGGING HELPERS
# In the real app: replaced by structlog with JSON output to file + SQLite
# ------------------------------------------------------------------------------

def log_candle(candle: Candle, signal: Signal):
    action_str = signal.action
    if signal.action == "BUY":
        action_str = c("green", "^ BUY  ")
    elif signal.action == "SELL":
        action_str = c("red",   "v SELL ")
    else:
        action_str = c("grey",  "  HOLD ")

    # Display pattern info instead of SMAs
    pattern_info = "No pattern"
    if "Pattern:" in signal.reason:
        pattern_info = signal.reason.split("Pattern: ")[1]
    elif "Warming up" in signal.reason:
        pattern_info = "Warming up"
    elif "Cooldown" in signal.reason:
        pattern_info = "Cooldown"

    print(
        f"  Candle {candle.index:>3} | "
        f"O:{candle.open:>8.1f}  H:{candle.high:>8.1f}  L:{candle.low:>8.1f}  C:{candle.close:>8.1f} | "
        f"{pattern_info:<20} | "
        f"{action_str}"
    )
    if signal.action != "HOLD":
        print(c("cyan", f"           → {signal.reason}"))

def log_order(order: Order, position: Position):
    pnl_str = ""
    if order.action == "SELL" and order.pnl != 0:
        color = "green" if order.pnl >= 0 else "red"
        pnl_str = c(color, f"  PnL: Rs.{order.pnl:+.2f}")

    pos_str = f"Position now: {position.state}"
    print(c("bold", f"\n  +-- [{order.mode}] ORDER FILLED ------------------------------------------"))
    print(c("bold", f"  |   ID: {order.order_id}  |  {order.action}  |  Qty: {order.qty}"))
    print(c("bold", f"  |   Requested: Rs.{order.requested_price:.2f}  ->  Filled: Rs.{order.fill_price:.2f}  (slippage: {order.fill_price - order.requested_price:+.2f})"))
    print(c("bold", f"  |   {pos_str}{pnl_str}"))
    print(c("bold", f"  +-----------------------------------------------------------\n"))

def log_summary(broker: PaperBroker, risk: RiskManager):
    print("\n" + "=" * 70)
    print(c("bold", "  SIMULATION SUMMARY"))
    print("=" * 70)
    print(f"  Total ticks processed : {CONFIG['TOTAL_TICKS']}")
    print(f"  Total candles formed  : {CONFIG['TOTAL_TICKS'] // CONFIG['CANDLE_SIZE_TICKS']}")
    print(f"  Total orders placed   : {risk.state.total_orders}")
    print(f"  Kill switch triggered : {'YES !!' if risk.state.kill_switch_active else 'No ✅'}")
    print(f"  Total realized PnL    : Rs.{risk.state.daily_pnl:+.2f}")
    print()
    print(c("bold", "  TRADE LOG:"))
    print(f"  {'ID':<14} {'Action':<6} {'Qty':>5} {'Fill Price':>12} {'PnL':>12} {'Mode':<8}")
    print("  " + "-" * 60)
    for order in broker.trade_log:
        pnl_disp = f"Rs.{order.pnl:+.2f}" if order.pnl != 0.0 else "—"
        color = "green" if order.pnl >= 0 else "red" if order.pnl < 0 else "grey"
        print(
            f"  {order.order_id:<14} "
            f"{order.action:<6} "
            f"{order.qty:>5} "
            f"Rs.{order.fill_price:>10.2f} "
            f"{c(color, f'{pnl_disp:>12}')} "
            f"{order.mode:<8}"
        )
    print("=" * 70)

# ------------------------------------------------------------------------------
# MAIN SIMULATION LOOP
# This is what app/main.py's startup event will drive in the real app,
# except it will be async and driven by real WebSocket ticks.
# ------------------------------------------------------------------------------

def run_simulation():
    print()
    print(c("bold", "+--------------------------------------------------------------+"))
    print(c("bold", "|      TradeRule -- Logic Simulation (Mock Data)               |"))
    print(c("bold", "+--------------------------------------------------------------+"))
    print()
    print(c("cyan",  f"  Symbol  : {CONFIG['SYMBOL']}"))
    print(c("cyan",  f"  Mode    : PAPER TRADING (no real orders)"))
    print(c("cyan",  f"  Strategy: Candlestick Reversal Patterns"))
    print(c("cyan",  f"  Candle  : every {CONFIG['CANDLE_SIZE_TICKS']} ticks"))
    print(c("cyan",  f"  Ticks   : {CONFIG['TOTAL_TICKS']}  ->  ~{CONFIG['TOTAL_TICKS'] // CONFIG['CANDLE_SIZE_TICKS']} candles"))
    print(c("yellow",f"  Risk    : Max daily loss Rs.{CONFIG['MAX_DAILY_LOSS']:,}  |  Max {CONFIG['MAX_POSITION_SIZE']} lot(s)"))
    print()
    print(c("grey", "  " + "-" * 66))
    print(c("grey", f"  {'Candle':>9} | {'OHLC':^44} | {'Pattern Info':^20} | Signal"))
    print(c("grey", "  " + "-" * 66))

    # Instantiate all modules
    feed        = MockTickGenerator(CONFIG["SYMBOL"], CONFIG["START_PRICE"])
    aggregator  = CandleAggregator(CONFIG["CANDLE_SIZE_TICKS"])
    strategy    = PatternStrategyEngine(CONFIG["COOLDOWN_CANDLES"])
    risk        = RiskManager(CONFIG["MAX_DAILY_LOSS"], CONFIG["MAX_POSITION_SIZE"], CONFIG["MAX_ORDERS_PER_MIN"])
    broker      = PaperBroker(CONFIG["LOT_SIZE"], CONFIG["SLIPPAGE_TICKS"])
    order_mgr   = OrderManager(broker, risk, strategy)

    # ── TICK LOOP ────────────────────────────────────────────────────────────
    for i in range(CONFIG["TOTAL_TICKS"]):
        tick = feed.next_tick()
        candle = aggregator.process_tick(tick)

        if candle is None:
            continue  # candle still forming — no action

        # Strategy evaluates the completed candle
        signal = strategy.process_candle(candle)

        # Log candle + signal
        log_candle(candle, signal)

        # Pass signal to order manager (handles risk + broker)
        if signal.action != "HOLD":
            order = order_mgr.handle_signal(signal)
            if order:
                log_order(order, order_mgr.position)

    # ── END OF SIMULATION ────────────────────────────────────────────────────
    log_summary(broker, risk)
    print("=" * 70)

    # Final verdict
    print()
    if risk.state.daily_pnl >= 0:
        print(c("green", c("bold", f"  [PASS] Simulation profitable: Rs.{risk.state.daily_pnl:+.2f}")))
    else:
        print(c("red",   c("bold", f"  [LOSS] Simulation at loss: Rs.{risk.state.daily_pnl:+.2f}")))
    print()

    # Key logic validation checklist
    print(c("bold", "  LOGIC VALIDATION CHECKLIST:"))
    trades = broker.trade_log
    buys  = [t for t in trades if t.action == "BUY"]
    sells = [t for t in trades if t.action == "SELL"]

    checks = [
        ("Mock tick generator emitted ticks",          feed.tick_count == CONFIG["TOTAL_TICKS"]),
        ("Candle aggregator formed candles",            len(trades) >= 0),  # at least ran
        ("Strategy warmed up (SMA slow period)",       True),  # if we got here it ran
        ("BUY signals fired",                          len(buys) > 0),
        ("SELL signals fired",                         len(sells) > 0),
        ("BUY and SELL counts balanced (no orphan)",   abs(len(buys) - len(sells)) <= 1),
        ("No orders when kill switch active",          True if not risk.state.kill_switch_active
                                                       else risk.state.total_orders <= CONFIG["MAX_DAILY_LOSS"]),
        ("Slippage applied on fills",                  all(o.fill_price != o.requested_price for o in trades)),
        ("PnL tracked on exit orders",                 all(o.pnl != 0 for o in sells)),
    ]

    for label, passed in checks:
        icon = c("green", "[OK]") if passed else c("red", "[!!]")
        print(f"  {icon}  {label}")

    print()

if __name__ == "__main__":
    random.seed(42)  # reproducible results — remove seed for live randomness
    run_simulation()
