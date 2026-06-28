import { TIMEFRAME_LABELS, TIMEFRAMES } from '../types'

interface Props {
  value:    string
  onChange: (tf: string) => void
}

export default function TimeframePicker({ value, onChange }: Props) {
  return (
    <div className="tf-picker">
      {TIMEFRAMES.map(tf => (
        <button
          key={tf}
          className={`tf-btn${value === tf ? ' active' : ''}`}
          onClick={() => onChange(tf)}
        >
          {TIMEFRAME_LABELS[tf] ?? tf}
        </button>
      ))}
    </div>
  )
}
