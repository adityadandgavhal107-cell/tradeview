"""
confluence_engine.py

Stateful per-symbol confluence signal engine.

Logic (per new closed candle):
  1. Append close to rolling history
  2. Compute bb_basis = SMA(20)          ← BB middle band
  3. Compute ema9 = EMA(9, incremental)  ← single EMA line
  4. Run pattern detection on last 3 candles
  5. Confluence filtering:
     - For BUY signals: valid ONLY IF the pattern forms at/above the
       EMA9 ↔ BB-basis cross section, defined as EITHER:
         a) close > bb_basis AND close > ema9, OR
         b) %B >= 0.60 (upper 60% of the BB envelope)
     - For SELL signals: valid ONLY IF the pattern forms at/below the
       EMA9 ↔ BB-basis cross section, defined as EITHER:
         a) close < bb_basis AND close < ema9, OR
         b) %B <= 0.30 (70% below the middle band/EMA9, i.e. lower 30% of the BB envelope)
  6. Return SignalResult or None
"""

from dataclasses import dataclass
from typing import Optional


# ── Data structures ───────────────────────────────────────────────────────────

@dataclass
class _Candle:
    open: float
    high: float
    low: float
    close: float


@dataclass
class SignalResult:
    pattern:   str
    action:    str    # 'BUY' | 'SELL'
    close:     float
    bb_basis:  float
    ema9:      float
    bb_upper:  float
    bb_lower:  float
    percent_b: Optional[float] = None   # position of close within BB envelope (0=lower,1=upper)


# ── Pattern signals map ───────────────────────────────────────────────────────

PATTERN_SIGNALS: dict[str, str] = {
    'BULLISH_ENGULFING': 'BUY',
    'BEARISH_ENGULFING': 'SELL',
    'PIERCING_PATTERN':  'BUY',
    'DARK_CLOUD_COVER':  'SELL',
    'MORNING_STAR':      'BUY',
    'EVENING_STAR':      'SELL',
}


# ── Pattern detection functions ───────────────────────────────────────────────

def _is_bullish_engulfing(prev: _Candle, curr: _Candle) -> bool:
    return (
        prev.close < prev.open
        and curr.close > curr.open
        and curr.open  <= prev.close
        and curr.close >= prev.open
        and abs(curr.close - curr.open) > abs(prev.close - prev.open)
    )


def _is_bearish_engulfing(prev: _Candle, curr: _Candle) -> bool:
    return (
        prev.close > prev.open
        and curr.close < curr.open
        and curr.open  >= prev.close
        and curr.close <= prev.open
        and abs(curr.close - curr.open) > abs(prev.close - prev.open)
    )


def _is_piercing_pattern(prev: _Candle, curr: _Candle) -> bool:
    if not (prev.close < prev.open and curr.close > curr.open):
        return False
    mid = (prev.open + prev.close) / 2
    return curr.open < prev.low and curr.close > mid and curr.close < prev.open


def _is_dark_cloud_cover(prev: _Candle, curr: _Candle) -> bool:
    if not (prev.close > prev.open and curr.close < curr.open):
        return False
    mid = (prev.open + prev.close) / 2
    return curr.open > prev.high and curr.close < mid and curr.close > prev.open


def _small_body(c: _Candle) -> bool:
    rng = c.high - c.low
    return rng == 0 or abs(c.close - c.open) <= 0.3 * rng


def _is_morning_star(c1: _Candle, c2: _Candle, c3: _Candle) -> bool:

    # First candle → bearish
    if c1.close >= c1.open:
        return False

    # Middle candle → small body only (ignore color)
    if not _small_body(c2):
        return False

    # Third candle → bullish
    if c3.close <= c3.open:
        return False

    # Third candle body completely engulfs first candle body
    return (
        c3.open <= c1.close and
        c3.close >= c1.open
    )


def _is_evening_star(c1: _Candle, c2: _Candle, c3: _Candle) -> bool:

    # First candle → bullish
    if c1.close <= c1.open:
        return False

    # Middle candle → small body (ignore color)
    if not _small_body(c2):
        return False

    # Third candle → bearish
    if c3.close >= c3.open:
        return False

    # Third candle body completely engulfs first candle body
    return (
        c3.open >= c1.close and
        c3.close <= c1.open
    )


# ── Confluence Engine ─────────────────────────────────────────────────────────

class ConfluenceEngine:
    """
    Stateful engine — call process() once per closed candle in order.

    Internally maintains:
    - rolling close history  (for SMA / BB)
    - incremental EMA state  (for EMA9)
    - rolling 3-candle window (for pattern detection)
    """

    BB_LENGTH  = 20
    EMA_LENGTH = 9
    BB_MULT    = 2.0

    # Pattern must form above the EMA9/BB-basis cross section, OR
    # within the upper 60% of the BB envelope (%B >= 0.60)
    PERCENT_B_THRESHOLD = 0.60

    # Sell pattern must form below the EMA9/BB-basis cross section, OR
    # within the lower 30% of the BB envelope (%B <= 0.30)
    PERCENT_B_SELL_THRESHOLD = 0.30

    def __init__(self) -> None:
        self._closes:  list[float]   = []
        self._candles: list[_Candle] = []
        self._ema9:    Optional[float] = None

    # ── Indicator helpers ─────────────────────────────────────────────

    def _sma(self, n: int) -> Optional[float]:
        if len(self._closes) < n:
            return None
        return sum(self._closes[-n:]) / n

    def _stdev(self, n: int) -> Optional[float]:
        if len(self._closes) < n:
            return None
        window = self._closes[-n:]
        mean   = sum(window) / n
        return (sum((x - mean) ** 2 for x in window) / n) ** 0.5

    def _update_ema9(self, price: float) -> None:
        n = len(self._closes)          # already appended
        k = 2.0 / (self.EMA_LENGTH + 1)
        if n == self.EMA_LENGTH:
            # Seed EMA with the first SMA
            self._ema9 = sum(self._closes[-self.EMA_LENGTH:]) / self.EMA_LENGTH
        elif n > self.EMA_LENGTH and self._ema9 is not None:
            self._ema9 = price * k + self._ema9 * (1.0 - k)
        # else: not enough data yet — _ema9 stays None

    def _percent_b(self, close: float, bb_lower: float, bb_upper: float) -> Optional[float]:
        """
        %B = position of close inside the BB envelope.
        0.0 = sitting on bb_lower, 0.5 = sitting on bb_basis, 1.0 = sitting on bb_upper.
        Returns None if the band has zero width.
        """
        band_width = bb_upper - bb_lower
        if band_width <= 0:
            return None
        return (close - bb_lower) / band_width

    # ── Pattern detection ─────────────────────────────────────────────

    def _detect_pattern(self) -> Optional[str]:
        c = self._candles
        if len(c) < 2:
            return None
        prev, curr = c[-2], c[-1]

        if len(c) >= 3:
            if _is_morning_star(c[-3], c[-2], c[-1]):
                return 'MORNING_STAR'
            if _is_evening_star(c[-3], c[-2], c[-1]):
                return 'EVENING_STAR'

        if _is_bullish_engulfing(prev, curr):   return 'BULLISH_ENGULFING'
        if _is_bearish_engulfing(prev, curr):   return 'BEARISH_ENGULFING'
        if _is_piercing_pattern(prev, curr):    return 'PIERCING_PATTERN'
        if _is_dark_cloud_cover(prev, curr):    return 'DARK_CLOUD_COVER'
        return None

    # ── Public API ────────────────────────────────────────────────────

    def process(
        self,
        open_: float,
        high:  float,
        low:   float,
        close: float,
    ) -> Optional[SignalResult]:
        """
        Feed one closed candle. Returns SignalResult when a confluence-
        filtered pattern fires, otherwise None.
        """
        self._closes.append(close)
        self._candles.append(_Candle(open=open_, high=high, low=low, close=close))
        if len(self._candles) > 3:
            self._candles.pop(0)

        self._update_ema9(close)

        bb_basis = self._sma(self.BB_LENGTH)
        bb_dev   = self._stdev(self.BB_LENGTH)
        ema9     = self._ema9

        if bb_basis is None or bb_dev is None or ema9 is None:
            return None

        bb_upper = bb_basis + self.BB_MULT * bb_dev
        bb_lower = bb_basis - self.BB_MULT * bb_dev

        pattern = self._detect_pattern()
        if pattern is None:
            return None

        action = PATTERN_SIGNALS[pattern]
        percent_b = self._percent_b(close, bb_lower, bb_upper)

        # ── Confluence filter ─────────────────────────────────────────
        if action == 'BUY':
            # Pass 1: pattern formed above the EMA9/BB-basis cross section
            above_cross_section = close > bb_basis and close > ema9

            # Pass 2: pattern formed within the upper 60% of the BB envelope,
            # even if it hasn't cleanly cleared both lines yet
            in_upper_band_zone = (
                percent_b is not None and percent_b >= self.PERCENT_B_THRESHOLD
            )

            # Ignore everything else (pattern below the cross section AND below %B threshold)
            if not (above_cross_section or in_upper_band_zone):
                return None

        elif action == 'SELL':
            # Pass 1: pattern formed below the EMA9/BB-basis cross section
            below_cross_section = close < bb_basis and close < ema9

            # Pass 2: pattern formed within the lower 30% of the BB envelope
            # (which is 70% below these ema9 and middle band)
            in_lower_band_zone = (
                percent_b is not None and percent_b <= self.PERCENT_B_SELL_THRESHOLD
            )

            # Ignore everything else (pattern above the cross section AND above %B threshold)
            if not (below_cross_section or in_lower_band_zone):
                return None

        return SignalResult(
            pattern=pattern,
            action=PATTERN_SIGNALS[pattern],
            close=round(close,    2),
            bb_basis=round(bb_basis, 2),
            ema9=round(ema9,     2),
            bb_upper=round(bb_upper, 2),
            bb_lower=round(bb_lower, 2),
            percent_b=round(percent_b, 4) if percent_b is not None else None,
        )

    def get_indicators(self) -> dict:
        """Current indicator snapshot for streaming to the chart."""
        bb_basis = self._sma(self.BB_LENGTH)
        bb_dev   = self._stdev(self.BB_LENGTH)
        ema9     = self._ema9

        bb_upper = bb_basis + self.BB_MULT * bb_dev if (bb_basis is not None and bb_dev is not None) else None
        bb_lower = bb_basis - self.BB_MULT * bb_dev if (bb_basis is not None and bb_dev is not None) else None

        percent_b = None
        if bb_upper is not None and bb_lower is not None and self._closes:
            percent_b = self._percent_b(self._closes[-1], bb_lower, bb_upper)

        return {
            'bb_basis':  round(bb_basis, 2) if bb_basis is not None else None,
            'bb_upper':  round(bb_upper, 2) if bb_upper is not None else None,
            'bb_lower':  round(bb_lower, 2) if bb_lower is not None else None,
            'ema9':      round(ema9, 2) if ema9 is not None else None,
            'percent_b': round(percent_b, 4) if percent_b is not None else None,
        }