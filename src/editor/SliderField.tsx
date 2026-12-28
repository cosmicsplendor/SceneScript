import React, { useEffect, useRef, useState } from 'react';

export interface ControlColors {
  text: string;
  muted: string;
  border: string;
  inputBg: string;
  surfaceBg: string;
  accent: string;
  danger: string;
  dangerBg: string;
  buttonBg: string;
  buttonBorder: string;
}

type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  clamp?: boolean;
  colors?: ControlColors;
  onPreview: (v: number) => void; // update the Player only
  onCommit: (v: number) => void;  // write to YAML
  validateCommit?: (v: number) => boolean;
};

export function SliderField({
  label,
  value,
  min,
  max,
  step,
  disabled = false,
  clamp = false,
  colors,
  onPreview,
  onCommit,
  validateCommit,
}: Props) {
  const [live, setLive] = useState<{ v: number; lo: number; hi: number } | null>(null);
  const [text, setText] = useState<string | null>(null);
  const holdDelayRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const holdValRef = useRef(value);
  const holdingRef = useRef(false);

  const v = live?.v ?? value;
  // widen the range for values outside it, and freeze it while dragging
  const lo = live?.lo ?? (clamp ? min : Math.min(min, value));
  const hi = live?.hi ?? (clamp ? max : Math.max(max, value));
  const round = (n: number) => Number(n.toFixed(3));
  const bound = (n: number) => (clamp ? Math.max(min, Math.min(max, n)) : n);

  const commitIfValid = (next: number) => {
    const b = bound(next);
    if (!validateCommit || validateCommit(b)) {
      onCommit(b);
    }
  };

  const clearHoldTimers = () => {
    if (holdDelayRef.current !== null) {
      window.clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  };

  useEffect(() => clearHoldTimers, []);

  const startHold = (e: React.PointerEvent<HTMLButtonElement>, d: number) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    clearHoldTimers();
    holdingRef.current = true;
    const startLo = Math.min(lo, value);
    const startHi = Math.max(hi, value);
    holdValRef.current = value;

    let tickCount = 0;
    const applyStep = () => {
      let mult = 1;
      if (!clamp) {
        if (tickCount >= 34) mult = 10;
        else if (tickCount >= 22) mult = 5;
        else if (tickCount >= 10) mult = 2;
      }
      tickCount += 1;
      const next = bound(round(holdValRef.current + d * mult));
      holdValRef.current = next;
      setLive({ v: next, lo: clamp ? min : Math.min(startLo, next), hi: clamp ? max : Math.max(startHi, next) });
      onPreview(next);
    };

    const scheduleNext = () => {
      const delay = clamp
        ? Math.max(50, 80 - tickCount * 2)
        : Math.max(28, 75 - tickCount * 2);
      holdDelayRef.current = window.setTimeout(() => {
        if (!holdingRef.current) return;
        applyStep();
        scheduleNext();
      }, delay);
    };

    applyStep();
    holdDelayRef.current = window.setTimeout(() => {
      if (!holdingRef.current) return;
      applyStep();
      scheduleNext();
    }, 300);
  };

  const endHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!holdingRef.current) return;
    holdingRef.current = false;
    clearHoldTimers();
    commitIfValid(holdValRef.current);
    setLive(null);
  };

  const release = () => {
    if (live) commitIfValid(live.v);
    setLive(null);
  };

  const typed = () => {
    if (text !== null && text.trim() !== '' && !Number.isNaN(Number(text))) {
      commitIfValid(Number(text));
    }
    setText(null);
  };

  const btnStyle: React.CSSProperties = {
    width: 22,
    height: 22,
    padding: 0,
    fontSize: 13,
    lineHeight: '20px',
    borderRadius: 4,
    border: `1px solid ${colors?.buttonBorder ?? '#444'}`,
    background: colors?.buttonBg ?? '#292929',
    color: colors?.text ?? '#eee',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
  };

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <span style={{ width: 48, fontSize: 11, color: colors?.muted ?? '#aaa', flexShrink: 0 }}>
        {label}
      </span>
      <input
        type="range"
        disabled={disabled}
        style={{ flex: 1, minWidth: 60, accentColor: colors?.accent }}
        min={lo}
        max={hi}
        step="any"
        value={v}
        onChange={(e) => {
          const n = bound(round(Math.round(Number(e.target.value) / step) * step));
          setLive({ v: n, lo, hi });
          onPreview(n);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyUp={release}
        onBlur={release}
      />
      <input
        disabled={disabled}
        style={{
          width: 80,
          height: 22,
          padding: '0 6px',
          fontSize: 11,
          fontFamily: 'Consolas, Monaco, monospace',
          background: colors?.inputBg ?? '#151515',
          color: colors?.text ?? '#eee',
          border: `1px solid ${colors?.border ?? '#333'}`,
          borderRadius: 4,
          opacity: disabled ? 0.5 : 1,
        }}
        value={text ?? v}
        onChange={(e) => setText(e.target.value)}
        onBlur={typed}
        onKeyDown={(e) => e.key === 'Enter' && typed()}
      />
      <button
        type="button"
        disabled={disabled}
        style={btnStyle}
        onPointerDown={(e) => startHold(e, -step)}
        onPointerUp={endHold}
        onPointerCancel={endHold}
      >
        −
      </button>
      <button
        type="button"
        disabled={disabled}
        style={btnStyle}
        onPointerDown={(e) => startHold(e, step)}
        onPointerUp={endHold}
        onPointerCancel={endHold}
      >
        +
      </button>
    </div>
  );
}
