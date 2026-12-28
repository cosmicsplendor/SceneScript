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

type RotationBoxProps = {
  axis: 'x' | 'y' | 'z';
  value: number;
  disabled?: boolean;
  colors?: ControlColors;
  onPreview: (deg: number) => void;
  onCommit: (deg: number) => void;
};

/** Draggable 0°–360° progress-box control for a single rotation axis. */
export function RotationBox({
  axis,
  value,
  disabled = false,
  colors,
  onPreview,
  onCommit,
}: RotationBoxProps) {
  const [live, setLive] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const liveRef = useRef(value);

  const deg = live ?? value;
  const clamped = Math.max(0, Math.min(360, deg));
  const pct = (clamped / 360) * 100;

  const degFromPointer = (el: HTMLDivElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    return Math.round(ratio * 360);
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    const next = degFromPointer(e.currentTarget, e.clientX);
    liveRef.current = next;
    setLive(next);
    onPreview(next);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const next = degFromPointer(e.currentTarget, e.clientX);
    if (next !== liveRef.current) {
      liveRef.current = next;
      setLive(next);
      onPreview(next);
    }
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!draggingRef.current) return;
    draggingRef.current = false;
    onCommit(liveRef.current);
    setLive(null);
  };

  return (
    <div
      role="slider"
      aria-label={`Rotation ${axis}`}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(clamped)}
      title={`${axis}: ${Math.round(deg)}° (drag 0°–360°)`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      style={{
        position: 'relative',
        height: 24,
        borderRadius: 4,
        border: `1px solid ${colors?.border ?? '#333'}`,
        background: colors?.inputBg ?? '#fff',
        overflow: 'hidden',
        cursor: disabled ? 'not-allowed' : 'default',
        opacity: disabled ? 0.5 : 1,
        userSelect: 'none',
        touchAction: 'none',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: `${pct}%`,
          background: colors?.accent ?? '#3b6ea5',
          pointerEvents: 'none',
        }}
      />
      <span
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          height: '100%',
          padding: '0 6px',
          fontSize: 11,
          fontWeight: 600,
          color: pct > 18 ? '#fff' : (colors?.muted ?? '#888'),
          pointerEvents: 'none',
        }}
      >
        <span>{axis}</span>
      </span>
      <span
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10,
          fontFamily: 'Consolas, Monaco, monospace',
          color: pct > 52 ? '#fff' : (colors?.text ?? '#eee'),
          pointerEvents: 'none',
        }}
      >
        {Math.round(deg)}°
      </span>
    </div>
  );
}
