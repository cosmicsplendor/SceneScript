import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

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

export type FieldStepType =
  | 'x'
  | 'y'
  | 'z'
  | 'objectScale'
  | 'modelScale'
  | 'alpha'
  | 'time';

const FIELD_STEP_CONFIG: Record<
  FieldStepType,
  { options: readonly number[] | null; fixed: number; min?: number; max?: number }
> = {
  x: { options: [0.1, 1, 10], fixed: 0.1 },
  y: { options: [100, 1000, 10000], fixed: 100 },
  z: { options: [100, 1000, 10000], fixed: 100 },
  objectScale: { options: [1, 10, 100], fixed: 1 },
  modelScale: { options: [100, 1000, 10000], fixed: 100 },
  alpha: { options: null, fixed: 0.05, min: 0, max: 1 },
  time: { options: null, fixed: 0.05, min: 0, max: 1 },
};

const DEFAULT_STEPS: Record<FieldStepType, number> = {
  x: 0.1,
  y: 100,
  z: 100,
  objectScale: 1,
  modelScale: 100,
  alpha: 0.05,
  time: 0.05,
};

interface StepPrefsContextValue {
  steps: Record<FieldStepType, number>;
  setStep: (fieldType: FieldStepType, step: number) => void;
}

const StepPrefsContext = createContext<StepPrefsContextValue>({
  steps: DEFAULT_STEPS,
  setStep: () => {},
});

/** Remembers the selected step per field type in UI state only (never written to YAML). */
export const StepPrefsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [steps, setSteps] = useState<Record<FieldStepType, number>>(DEFAULT_STEPS);

  const setStep = useCallback((fieldType: FieldStepType, step: number) => {
    setSteps((prev) => (prev[fieldType] === step ? prev : { ...prev, [fieldType]: step }));
  }, []);

  return (
    <StepPrefsContext.Provider value={{ steps, setStep }}>
      {children}
    </StepPrefsContext.Provider>
  );
};

/** Remove IEEE-754 float noise such as 0.30000000000000004 without rounding to a step. */
function cleanFloat(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const cleaned = Number(n.toPrecision(12));
  return Object.is(cleaned, -0) ? 0 : cleaned;
}

interface NumberFieldProps {
  label: string;
  fieldType: FieldStepType;
  value: number;
  disabled?: boolean;
  colors: ControlColors;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
  /** Optional validation hook (e.g. reject duplicate keyframe times on commit). */
  validateCommit?: (value: number) => boolean;
}

export const NumberField: React.FC<NumberFieldProps> = ({
  label,
  fieldType,
  value,
  disabled = false,
  colors,
  onPreview,
  onCommit,
  validateCommit,
}) => {
  const { steps, setStep } = useContext(StepPrefsContext);
  const config = FIELD_STEP_CONFIG[fieldType];
  const activeStep = config.options ? (steps[fieldType] ?? config.fixed) : config.fixed;

  const [draft, setDraft] = useState(String(value));
  const [scrubbing, setScrubbing] = useState(false);

  const modeRef = useRef<'none' | 'button' | 'key' | 'scrub'>('none');
  const startValRef = useRef(value);
  const liveValRef = useRef(value);
  const scrubStartXRef = useRef(0);
  const holdDelayRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);

  const clampValue = useCallback(
    (v: number) => {
      let next = v;
      if (config.min !== undefined) next = Math.max(config.min, next);
      if (config.max !== undefined) next = Math.min(config.max, next);
      return next;
    },
    [config.min, config.max],
  );

  const clearHoldTimers = useCallback(() => {
    if (holdDelayRef.current !== null) {
      window.clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  const cancelSession = useCallback(() => {
    if (modeRef.current === 'none') return;
    clearHoldTimers();
    modeRef.current = 'none';
    setScrubbing(false);
    const oldVal = startValRef.current;
    liveValRef.current = oldVal;
    setDraft(String(oldVal));
    onPreview(oldVal);
  }, [clearHoldTimers, onPreview]);

  const finishSession = useCallback(() => {
    if (modeRef.current === 'none') return;
    clearHoldTimers();
    modeRef.current = 'none';
    setScrubbing(false);
    const finalVal = liveValRef.current;
    const startVal = startValRef.current;
    if (finalVal !== startVal && (!validateCommit || validateCommit(finalVal))) {
      onCommit(finalVal);
    } else {
      setDraft(String(startVal));
      liveValRef.current = startVal;
      onPreview(startVal);
    }
  }, [clearHoldTimers, onCommit, onPreview, validateCommit]);

  // Sync draft text from external value only when no interactive session is active.
  useEffect(() => {
    if (modeRef.current === 'none') {
      setDraft(String(value));
      liveValRef.current = value;
      startValRef.current = value;
    }
  }, [value]);

  // Cleanup timers on unmount.
  useEffect(() => clearHoldTimers, [clearHoldTimers]);

  // Global Escape cancels active scrub or button-hold session.
  useEffect(() => {
    if (!scrubbing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelSession();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [scrubbing, cancelSession]);

  const stepBy = (direction: 1 | -1) => {
    const next = clampValue(cleanFloat(liveValRef.current + direction * activeStep));
    if (next === liveValRef.current) return;
    liveValRef.current = next;
    setDraft(String(next));
    onPreview(next);
  };

  // --- Press-and-hold +/- buttons ---
  const handleButtonDown = (e: React.PointerEvent<HTMLButtonElement>, direction: 1 | -1) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    modeRef.current = 'button';
    startValRef.current = value;
    liveValRef.current = value;
    stepBy(direction);
    holdDelayRef.current = window.setTimeout(() => {
      holdDelayRef.current = null;
      holdIntervalRef.current = window.setInterval(() => {
        stepBy(direction);
      }, 75);
    }, 300);
  };

  const handleButtonUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (modeRef.current === 'button') finishSession();
  };

  // --- Label horizontal scrub (1 selected step per 4 px) ---
  const handleLabelDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    modeRef.current = 'scrub';
    setScrubbing(true);
    scrubStartXRef.current = e.clientX;
    startValRef.current = value;
    liveValRef.current = value;
  };

  const handleLabelMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (modeRef.current !== 'scrub') return;
    const dx = e.clientX - scrubStartXRef.current;
    const stepCount = Math.trunc(dx / 4);
    const next = clampValue(cleanFloat(startValRef.current + stepCount * activeStep));
    if (next !== liveValRef.current) {
      liveValRef.current = next;
      setDraft(String(next));
      onPreview(next);
    }
  };

  const handleLabelUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (modeRef.current === 'scrub') finishSession();
  };

  // --- Text input ---
  const commitTyped = () => {
    if (modeRef.current === 'key') {
      finishSession();
      return;
    }
    const trimmed = draft.trim();
    const parsed = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const bounded = clampValue(parsed);
    if (bounded !== value && (!validateCommit || validateCommit(bounded))) {
      setDraft(String(bounded));
      onCommit(bounded);
    } else {
      setDraft(String(value));
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (modeRef.current !== 'key') {
        const current = Number(draft.trim());
        const base = Number.isFinite(current) ? current : value;
        modeRef.current = 'key';
        startValRef.current = value;
        liveValRef.current = base;
      }
      stepBy(e.key === 'ArrowUp' ? 1 : -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitTyped();
      (e.target as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (modeRef.current === 'key') {
        cancelSession();
      } else {
        setDraft(String(value));
      }
      (e.target as HTMLInputElement).blur();
    }
  };

  const handleInputKeyUp = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && modeRef.current === 'key') {
      finishSession();
    }
  };

  const stepBtnStyle: React.CSSProperties = {
    width: 22,
    height: 22,
    padding: 0,
    fontSize: 13,
    lineHeight: '20px',
    textAlign: 'center',
    borderRadius: 4,
    border: `1px solid ${colors.buttonBorder}`,
    background: colors.buttonBg,
    color: colors.text,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    flexShrink: 0,
    userSelect: 'none',
    touchAction: 'none',
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
      <span
        onPointerDown={handleLabelDown}
        onPointerMove={handleLabelMove}
        onPointerUp={handleLabelUp}
        onPointerCancel={handleLabelUp}
        title={disabled ? undefined : `Drag horizontally to scrub (±${activeStep} per 4px, Esc to cancel)`}
        style={{
          width: 44,
          flexShrink: 0,
          fontSize: 11,
          color: scrubbing ? colors.text : colors.muted,
          cursor: disabled ? 'default' : 'ew-resize',
          userSelect: 'none',
          touchAction: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>

      <input
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitTyped}
        onKeyDown={handleInputKeyDown}
        onKeyUp={handleInputKeyUp}
        style={{
          flex: 1,
          minWidth: 52,
          height: 22,
          padding: '0 6px',
          fontSize: 11,
          fontFamily: 'Consolas, Monaco, monospace',
          background: colors.inputBg,
          color: colors.text,
          border: `1px solid ${colors.border}`,
          borderRadius: 4,
          opacity: disabled ? 0.5 : 1,
        }}
      />

      <button
        type="button"
        disabled={disabled}
        aria-label={`Decrease ${label} by ${activeStep}`}
        title={`−${activeStep} (hold to repeat)`}
        onPointerDown={(e) => handleButtonDown(e, -1)}
        onPointerUp={handleButtonUp}
        onPointerCancel={handleButtonUp}
        style={stepBtnStyle}
      >
        −
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label={`Increase ${label} by ${activeStep}`}
        title={`+${activeStep} (hold to repeat)`}
        onPointerDown={(e) => handleButtonDown(e, 1)}
        onPointerUp={handleButtonUp}
        onPointerCancel={handleButtonUp}
        style={stepBtnStyle}
      >
        +
      </button>

      {config.options && (
        <div
          role="group"
          aria-label={`${label} step size`}
          style={{
            display: 'inline-flex',
            border: `1px solid ${colors.border}`,
            borderRadius: 4,
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {config.options.map((opt) => {
            const active = activeStep === opt;
            return (
              <button
                key={opt}
                type="button"
                disabled={disabled}
                onClick={() => setStep(fieldType, opt)}
                title={`Step size: ${opt}`}
                style={{
                  height: 20,
                  padding: '0 4px',
                  fontSize: 9,
                  fontFamily: 'Consolas, Monaco, monospace',
                  border: 0,
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  background: active ? colors.accent : colors.buttonBg,
                  color: active ? '#fff' : colors.muted,
                  opacity: disabled ? 0.5 : 1,
                }}
              >
                {opt >= 1000 ? `${opt / 1000}k` : opt}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
