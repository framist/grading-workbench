import { useId, type CSSProperties } from 'react';
import './number-slider.css';

export function NumberSlider({id, label, min, max, value, lower = min, upper = max, onChange, disabled, describedBy}: {
  id?: string;
  label: string;
  min: number;
  max: number;
  value: number;
  lower?: number;
  upper?: number;
  onChange(value: number): void;
  disabled?: boolean;
  describedBy?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  // The scale stays fixed. Paired sliders constrain the value, never each other's track.
  const steps = max - min;
  const percent = steps ? (value - min) * 100 / steps : 0;
  return <div className="number-slider">
    <div className="number-slider-caption">
      <label htmlFor={inputId}>{label}</label>
      <span aria-hidden="true">{value}</span>
    </div>
    <div className="slider-track">
      <input id={inputId} type="range" min={min} max={max} step={1} value={value}
        style={{'--slider-fill': percent + '%'} as CSSProperties} aria-describedby={describedBy}
        aria-valuemin={lower} aria-valuemax={upper} disabled={disabled || lower === upper}
        onChange={e => {
          const next = Math.min(upper, Math.max(lower, e.currentTarget.valueAsNumber));
          if (next !== value) onChange(next);
        }} />
      <div className="slider-scale" aria-hidden="true">
        {Array.from({ length: steps + 1 }, (_, i) =>
          <span key={i} data-filled={min + i < value} data-current={min + i === value} />)}
      </div>
    </div>
  </div>;
}
