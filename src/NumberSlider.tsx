import { useId, type CSSProperties } from 'react';
import './number-slider.css';

export function NumberSlider({id, label, min, max, value, onChange, disabled, describedBy}: {
  id?: string;
  label: string;
  min: number;
  max: number;
  value: number;
  onChange(value: number): void;
  disabled?: boolean;
  describedBy?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const percent = max === min ? 100 : (value - min) * 100 / (max - min);
  return <div className="number-slider">
    <div className="number-slider-caption">
      <label htmlFor={inputId}>{label}</label>
      <span aria-hidden="true">{value}</span>
    </div>
    <input id={inputId} type="range" min={min} max={max} step={1} value={value}
      style={{'--slider-fill': percent + '%'} as CSSProperties} aria-describedby={describedBy}
      disabled={disabled || min === max} onChange={e => onChange(e.currentTarget.valueAsNumber)} />
  </div>;
}
