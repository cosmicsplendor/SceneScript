import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, PlayerRef } from '@remotion/player';
import { AbsoluteFill } from 'remotion';
import yaml from 'js-yaml';
import { basicSetup } from 'codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { copyLineDown, copyLineUp, deleteLine, indentWithTab, toggleComment } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { yaml as yamlLanguage } from '@codemirror/lang-yaml';
import { tags } from '@lezer/highlight';
import { RaceScene } from './components/TransferMarket/components/Race';
import { createRaceSchema, formatZodIssues, type FrameRegistry } from './components/TransferMarket/components/Race/schema';
import { ObjectsPanel } from './editor/ObjectsPanel';
import { getActiveSequence, hashText } from './editor/yamlOps';
import type { ControlColors } from './editor/SliderField';
import './tailwind.css';
import './fonts.css';

const STORAGE_KEY = 'scene-script-animation-yaml';
const THEME_STORAGE_KEY = 'scene-script-editor-theme';
const FPS = 60;

type ThemeMode = 'dark' | 'light';

type Palette = {
  appBg: string;
  text: string;
  border: string;
  buttonBg: string;
  buttonBorder: string;
  buttonText: string;
  segmentBg: string;
  segmentActiveBg: string;
  segmentActiveText: string;
  editorBg: string;
  editorText: string;
  errorBg: string;
  errorText: string;
  mainBg: string;
  timelineBg: string;
  trackLabelBg: string;
  trackRowBorder: string;
  laneBg: string;
  rulerBg: string;
  rulerBorder: string;
  tickBorder: string;
  muted: string;
  subtle: string;
  timeText: string;
  sequenceA: string;
  sequenceB: string;
  objectClip: string;
  playhead: string;
};

const PALETTES: Record<ThemeMode, Palette> = {
  dark: {
    appBg: '#111',
    text: '#eee',
    border: '#333',
    buttonBg: '#292929',
    buttonBorder: '#444',
    buttonText: '#ddd',
    segmentBg: '#242424',
    segmentActiveBg: '#3b6ea5',
    segmentActiveText: '#fff',
    editorBg: '#151515',
    editorText: '#d6deeb',
    errorBg: '#461818',
    errorText: '#ffb4b4',
    mainBg: '#0b0b0b',
    timelineBg: '#171717',
    trackLabelBg: '#1b1b1b',
    trackRowBorder: '#292929',
    laneBg: '#141414',
    rulerBg: '#1a1a1a',
    rulerBorder: '#303030',
    tickBorder: '#555',
    muted: '#777',
    subtle: '#303030',
    timeText: '#bbb',
    sequenceA: '#42627a',
    sequenceB: '#5a4777',
    objectClip: '#4a734f',
    playhead: '#ff4d67',
  },
  light: {
    appBg: '#f5f5f7',
    text: '#1c1c1e',
    border: '#d8d8dc',
    buttonBg: '#ffffff',
    buttonBorder: '#c8c8cc',
    buttonText: '#1c1c1e',
    segmentBg: '#ffffff',
    segmentActiveBg: '#3b6ea5',
    segmentActiveText: '#fff',
    editorBg: '#ffffff',
    editorText: '#20303f',
    errorBg: '#fdecec',
    errorText: '#a11b1b',
    mainBg: '#ffffff',
    timelineBg: '#f2f2f4',
    trackLabelBg: '#ececef',
    trackRowBorder: '#e2e2e6',
    laneBg: '#fafafa',
    rulerBg: '#f0f0f2',
    rulerBorder: '#d8d8dc',
    tickBorder: '#c0c0c4',
    muted: '#8a8a8e',
    subtle: '#d8d8dc',
    timeText: '#4a4a4e',
    sequenceA: '#9dbfd6',
    sequenceB: '#b8a9d4',
    objectClip: '#a8cfab',
    playhead: '#e0344f',
  },
};

const SunIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

const MoonIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);

const PLACEHOLDER_YAML = `# Basic RaceScene proof of concept
Clips:
  pulse:
    FrameDuration: 0.1
    Prefix: dot
    Frames: [1]
    Playback: Loop
StartSequence: intro
Modifiers:
  Float:
    Type: Sequence
    TargetProperty: position.y
    Playback: Loop
    Interpolation: sineInOut
    Values: [0, 1, 0, -1, 0]
    CycleDuration: 3
    Amplitude: 25

FOV: 120
ORIGIN_Y: 0.6
FogFactor: 0
cameraOrientation:
  x: 0
  y: 0
  z: 0
HidePrevious: false

Sequence:
  - EventID: intro
    Duration: 300
    Camera:
      Keyframes:
        "0":
          x: 0
          y: 0
          z: 1000
          fov: 120
    Objects:
      - ID: example
        Initial:
          frame: clifftop
          pos:
            x: 0
            y: 0
            z: 1000
          scale: 1
        Keyframes:
          - Time: 0
            Frame: clifftop
            Alpha: 1
          - Time: 5
            Frame: clifftop
            Alpha: 1
`;

const Preview: React.FC<{ data: any }> = ({ data }) => (
  <AbsoluteFill>
    <RaceScene data={data} />
  </AbsoluteFill>
);

const loadInitialYaml = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? PLACEHOLDER_YAML;
  } catch {
    return PLACEHOLDER_YAML;
  }
};

const darkHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: '#6a9955', fontStyle: 'italic' },
  { tag: [tags.atom, tags.bool, tags.number, tags.null], color: '#b5cea8' },
  { tag: [tags.string, tags.special(tags.string)], color: '#ce9178' },
  { tag: [tags.propertyName, tags.attributeName], color: '#9cdcfe' },
  { tag: [tags.keyword, tags.operatorKeyword], color: '#569cd6' },
  { tag: tags.definitionKeyword, color: '#c586c0' },
  { tag: [tags.operator, tags.punctuation], color: '#d4d4d4' },
]);

const lightHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: '#008000', fontStyle: 'italic' },
  { tag: [tags.atom, tags.bool, tags.number, tags.null], color: '#098658' },
  { tag: [tags.string, tags.special(tags.string)], color: '#a31515' },
  { tag: [tags.propertyName, tags.attributeName], color: '#001080' },
  { tag: [tags.keyword, tags.operatorKeyword], color: '#0000ff' },
  { tag: tags.definitionKeyword, color: '#af00db' },
  { tag: [tags.operator, tags.punctuation], color: '#333' },
]);

const buildEditorTheme = (palette: Palette, dark: boolean) =>
  EditorView.theme(
    {
      '&': { backgroundColor: palette.editorBg, color: palette.editorText, height: '100%', userSelect: 'text', WebkitUserSelect: 'text' },
      '.cm-scroller': {
        fontFamily: 'Consolas, Monaco, monospace',
        fontSize: '13px',
        lineHeight: '1.55',
        overflow: 'auto',
        scrollbarColor: dark ? '#3a3a3a #151515' : '#c1c1c1 #f1f1f1',
      },
      '.cm-scroller::-webkit-scrollbar': { width: '12px', height: '12px' },
      '.cm-scroller::-webkit-scrollbar-track': { background: dark ? '#151515' : '#f1f1f1' },
      '.cm-scroller::-webkit-scrollbar-thumb': {
        background: dark ? '#3a3a3a' : '#c1c1c1',
        borderRadius: '6px',
        border: `3px solid ${dark ? '#151515' : '#f1f1f1'}`,
      },
      '.cm-scroller::-webkit-scrollbar-thumb:hover': { background: dark ? '#4d4d4d' : '#a8a8a8' },
      '.cm-scroller::-webkit-scrollbar-corner': { background: dark ? '#151515' : '#f1f1f1' },
      '.cm-content': { padding: '10px 0', caretColor: palette.text, userSelect: 'text', WebkitUserSelect: 'text' },
      '.cm-gutters': { backgroundColor: palette.editorBg, color: palette.muted, border: 'none', borderRight: `1px solid ${palette.border}` },
      '.cm-activeLine': { backgroundColor: dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.035)' },
      '.cm-activeLineGutter': { backgroundColor: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)', color: palette.text },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': { backgroundColor: dark ? '#264f78' : '#add6ff' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: palette.text },
      '.cm-matchingBracket': { backgroundColor: dark ? 'rgba(120,180,255,0.25)' : 'rgba(0,90,180,0.18)', outline: '1px solid rgba(120,180,255,0.5)' },
      '.cm-tooltip': { backgroundColor: palette.timelineBg, color: palette.text, border: `1px solid ${palette.border}` },
    },
    { dark },
  );

// VS Code style shortcuts layered on top of the defaults from basicSetup.
const editorKeymap = Prec.high(
  keymap.of([
    { key: 'Mod-Shift-k', run: deleteLine },
    { key: 'Mod-k Mod-c', run: toggleComment },
    { key: 'Mod-Shift-ArrowUp', run: copyLineUp },
    { key: 'Mod-Shift-ArrowDown', run: copyLineDown },
    indentWithTab,
  ]),
);

const CodeEditor: React.FC<{
  value: string;
  onChange: (next: string) => void;
  palette: Palette;
  dark: boolean;
}> = ({ value, onChange, palette, dark }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const paletteRef = useRef(palette);
  const darkRef = useRef(dark);
  const valueRef = useRef(value);

  onChangeRef.current = onChange;
  paletteRef.current = palette;
  darkRef.current = dark;
  valueRef.current = value;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          basicSetup,
          yamlLanguage(),
          themeCompartment.current.of([
            buildEditorTheme(paletteRef.current, darkRef.current),
            syntaxHighlighting(darkRef.current ? darkHighlightStyle : lightHighlightStyle),
          ]),
          editorKeymap,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeCompartment.current.reconfigure([
        buildEditorTheme(palette, dark),
        syntaxHighlighting(dark ? darkHighlightStyle : lightHighlightStyle),
      ]),
    });
  }, [palette, dark]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={hostRef} style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', userSelect: 'text', WebkitUserSelect: 'text' }} />;
};

const EditorApp = () => {
  const [mode, setMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'light' || saved === 'dark' ? saved : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [leftTab, setLeftTab] = useState<'code' | 'ui'>('code');
  const [uiTab, setUiTab] = useState<'camera' | 'models' | 'objects'>('objects');
  const [source, setSource] = useState(loadInitialYaml);
  const [error, setError] = useState<string | null>(null);
  const [frameNames, setFrameNames] = useState<FrameRegistry>(null);
  const [lastGood, setLastGood] = useState<any>(null);
  const [previewOverride, setPreviewOverride] = useState<any>(null);
  const [currentFrame, setCurrentFrame] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const playerRef = useRef<PlayerRef>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const leftSectionRef = useRef<HTMLElement>(null);
  const previewTimerRef = useRef<number | null>(null);
  const errorTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const skipNextDebounceRef = useRef(false);
  const lastSavedHashRef = useRef<string | null>(null);

  const c = PALETTES[mode];
  const controlColors: ControlColors = useMemo(
    () => ({
      text: c.text,
      muted: c.muted,
      border: c.border,
      inputBg: c.editorBg,
      surfaceBg: c.timelineBg,
      accent: c.segmentActiveBg,
      danger: c.errorText,
      dangerBg: c.errorBg,
      buttonBg: c.buttonBg,
      buttonBorder: c.buttonBorder,
    }),
    [c],
  );

  // Load texture-atlas frame names so sprite references can be validated.
  useEffect(() => {
    let cancelled = false;
    fetch('/texatlas/atlasmeta.cson')
      .then((response) => response.json())
      .then((meta: Record<string, unknown>) => {
        if (cancelled) return;
        const names = new Set(Object.keys(meta).filter((key) => key !== '_generated'));
        setFrameNames(names);
      })
      .catch(() => {
        // Atlas unavailable: leave frameNames null so frame checks are skipped.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const schema = useMemo(() => createRaceSchema(frameNames), [frameNames]);

  // Evaluate on every keystroke so the "out of date" dot can react immediately.
  const validation = useMemo(() => {
    try {
      const data = yaml.load(source);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false as const, data: null, message: 'The document must contain a YAML object.' };
      }
      const result = schema.safeParse(data);
      if (!result.success) {
        return { ok: false as const, data: null, message: formatZodIssues(result.error) };
      }
      return { ok: true as const, data, message: null };
    } catch (reason) {
      return {
        ok: false as const,
        data: null,
        message: reason instanceof Error ? reason.message : String(reason),
      };
    }
  }, [source, schema]);

  const stale = !validation.ok;

  const cancelTypingDebounces = () => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (errorTimerRef.current !== null) {
      window.clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  };

  // Preview: commit 25ms after typing stops, and only when parse + schema both pass.
  useEffect(() => {
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    if (!validation.ok) return;
    const timeout = window.setTimeout(() => {
      previewTimerRef.current = null;
      setLastGood(validation.data);
      setPreviewOverride(null);
    }, 25);
    previewTimerRef.current = timeout;
    return () => {
      window.clearTimeout(timeout);
      if (previewTimerRef.current === timeout) previewTimerRef.current = null;
    };
  }, [validation]);

  // Errors: surface after 1.5s of stillness, clear the instant the text is valid.
  useEffect(() => {
    if (validation.ok) {
      setError(null);
      return;
    }
    const timeout = window.setTimeout(() => {
      errorTimerRef.current = null;
      setError(validation.message);
    }, 1500);
    errorTimerRef.current = timeout;
    return () => {
      window.clearTimeout(timeout);
      if (errorTimerRef.current === timeout) errorTimerRef.current = null;
    };
  }, [validation]);

  // Autosave: valid documents only, 500ms after typing stops, with a content hash check.
  useEffect(() => {
    if (!validation.ok) return;
    const timeout = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      const nextHash = hashText(source);
      let existingHash: string | null = lastSavedHashRef.current;
      if (existingHash === null) {
        try {
          const existing = localStorage.getItem(STORAGE_KEY);
          existingHash = existing !== null ? hashText(existing) : null;
        } catch {
          existingHash = null;
        }
      }
      if (nextHash !== existingHash) {
        try {
          localStorage.setItem(STORAGE_KEY, source);
          lastSavedHashRef.current = nextHash;
        } catch {
          // Ignore storage quota errors
        }
      }
    }, 500);
    autosaveTimerRef.current = timeout;
    return () => {
      window.clearTimeout(timeout);
      if (autosaveTimerRef.current === timeout) autosaveTimerRef.current = null;
    };
  }, [validation, source]);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }, [mode]);

  // Apply UI edits immediately and cancel pending typing debounces.
  const commitFromUi = (nextSource: string) => {
    cancelTypingDebounces();
    if (nextSource !== source) {
      skipNextDebounceRef.current = true;
    }
    setPreviewOverride(null);
    setSource(nextSource);
    try {
      const data = yaml.load(nextSource);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const result = schema.safeParse(data);
        if (result.success) {
          setLastGood(data);
          setError(null);
        }
      }
    } catch {
      // Invalid YAML will be caught by the regular validation effect.
    }
  };

  const handlePreviewMutate = (mutator: ((draft: any) => void) | null) => {
    if (!mutator) {
      setPreviewOverride(null);
      return;
    }
    const base = lastGood;
    if (!base) return;
    const draft = JSON.parse(JSON.stringify(base));
    mutator(draft);
    setPreviewOverride(draft);
  };

  const previewData = previewOverride ?? lastGood;
  // Memoize inputProps so Player doesn't re-resolve composition props on every frame tick.
  const playerInputProps = useMemo(() => ({ data: previewData }), [previewData]);
  const activeSequence = useMemo(
    () => getActiveSequence(validation.ok ? validation.data : lastGood),
    [validation, lastGood],
  );

  const durationInFrames = useMemo(() => {
    if (!lastGood) return FPS * 5;
    const sequence = (lastGood as any).Sequence;
    if (!Array.isArray(sequence)) return FPS * 5;
    return sequence.reduce((total, event) => {
      const duration = Number(event?.Duration);
      return total + (Number.isFinite(duration) && duration > 0 ? duration : 0);
    }, 0) || FPS * 5;
  }, [lastGood]);

  const timeline = useMemo(() => {
    const sequence = lastGood ? (lastGood as any).Sequence : null;
    if (!Array.isArray(sequence)) return { sequences: [], objectTracks: [] };

    let offset = 0;
    const sequences = sequence.map((event: any) => {
      const duration = Number(event?.Duration);
      const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
      const item = {
        label: String(event?.EventID ?? 'Sequence'),
        start: offset,
        duration: safeDuration,
      };
      offset += safeDuration;
      return item;
    });

    const objectNames = new Set<string>();
    sequence.forEach((event: any) => {
      event?.Objects?.forEach((object: any) => {
        if (object?.ID) objectNames.add(String(object.ID));
      });
      event?.Models?.forEach((model: any) => {
        if (model?.ID) objectNames.add(String(model.ID));
      });
    });

    const objectTracks = Array.from(objectNames).map((name) => {
      let trackOffset = 0;
      const clips = sequence.flatMap((event: any) => {
        const duration = Number(event?.Duration);
        const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
        const present = [
          ...(event?.Objects ?? []),
          ...(event?.Models ?? []),
        ].some((item: any) => String(item?.ID) === name);
        const clip = present
          ? [{ start: trackOffset, duration: safeDuration }]
          : [];
        trackOffset += safeDuration;
        return clip;
      });
      return { name, clips };
    });

    return { sequences, objectTracks };
  }, [lastGood]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrame = (event: { detail: { frame: number } }) => setCurrentFrame(event.detail.frame);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => setIsPlaying(false);
    player.addEventListener('frameupdate', onFrame);
    player.addEventListener('play', onPlay);
    player.addEventListener('pause', onPause);
    player.addEventListener('ended', onEnded);
    return () => {
      player.removeEventListener('frameupdate', onFrame);
      player.removeEventListener('play', onPlay);
      player.removeEventListener('pause', onPause);
      player.removeEventListener('ended', onEnded);
    };
  }, [lastGood, durationInFrames]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;

      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (leftSectionRef.current?.contains(target)) return;
      if (
        target.isContentEditable ||
        target.closest('input, textarea, select, [contenteditable="true"], .cm-editor')
      ) return;

      event.preventDefault();
      playerRef.current?.toggle();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const seek = (frame: number) => {
    const safeFrame = Math.max(0, Math.min(durationInFrames - 1, Math.round(frame)));
    playerRef.current?.seekTo(safeFrame);
    setCurrentFrame(safeFrame);
  };

  const seekFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = laneRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const progress = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    seek(progress * (durationInFrames - 1));
  };

  const tickStep = durationInFrames > FPS * 20 ? FPS * 5 : FPS;
  const ticks = [];
  for (let frame = 0; frame <= durationInFrames; frame += tickStep) ticks.push(frame);

  const reset = () => {
    setSource(PLACEHOLDER_YAML);
  };

  const blurLeftEditor = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (
        active.closest('.cm-editor') ||
        active.isContentEditable ||
        active.matches('input, textarea, select, [contenteditable="true"]')
      )
    ) {
      active.blur();
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '42% 58%', gridTemplateRows: '100vh', height: '100vh', overflow: 'hidden', background: c.appBg, color: c.text, userSelect: 'none', WebkitUserSelect: 'none' }}>
      <section ref={leftSectionRef} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflow: 'hidden', borderRight: `1px solid ${c.border}` }}>
        <header style={{ height: 44, flex: '0 0 44px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 12px', borderBottom: `1px solid ${c.border}` }}>
          <div style={{ display: 'inline-flex', border: `1px solid ${c.border}`, borderRadius: 6, overflow: 'hidden' }}>
            {([
              { id: 'code', label: 'Code' },
              { id: 'ui', label: 'UI' },
            ] as const).map((tab) => {
              const active = leftTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setLeftTab(tab.id)}
                  style={{
                    padding: '4px 12px',
                    fontSize: 12,
                    fontWeight: active ? 600 : 400,
                    cursor: 'pointer',
                    border: 0,
                    background: active ? c.segmentActiveBg : c.segmentBg,
                    color: active ? c.segmentActiveText : c.buttonText,
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <span style={{ fontSize: 12, color: c.muted, marginRight: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            animation.yaml
          </span>
          <button onClick={reset} style={{ color: c.buttonText, background: c.buttonBg, border: `1px solid ${c.buttonBorder}`, borderRadius: 4, padding: '5px 8px', cursor: 'pointer' }}>
            Reset
          </button>
        </header>

        {leftTab === 'code' ? (
          <CodeEditor value={source} onChange={setSource} palette={c} dark={mode === 'dark'} />
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: c.editorBg }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderBottom: `1px solid ${c.border}` }}>
              {([
                { id: 'camera', label: 'Camera' },
                { id: 'models', label: 'Models' },
                { id: 'objects', label: 'Objects' },
              ] as const).map((sub) => {
                const active = uiTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    onClick={() => setUiTab(sub.id)}
                    style={{
                      padding: '4px 10px',
                      fontSize: 12,
                      cursor: 'pointer',
                      borderRadius: 4,
                      border: `1px solid ${active ? c.segmentActiveBg : c.border}`,
                      background: active ? c.segmentActiveBg : c.segmentBg,
                      color: active ? c.segmentActiveText : c.buttonText,
                    }}
                  >
                    {sub.label}
                  </button>
                );
              })}
              {stale && (
                <span style={{ marginLeft: 'auto', fontSize: 11, color: c.errorText }}>
                  Fix YAML to edit
                </span>
              )}
            </div>

            {!activeSequence.event ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, textAlign: 'center', fontSize: 12, color: c.muted }}>
                Set a top-level StartSequence matching an EventID in Sequence to edit it here.
              </div>
            ) : uiTab === 'objects' ? (
              <ObjectsPanel
                source={source}
                event={activeSequence.event}
                seqIndex={activeSequence.index}
                seqStartFrame={activeSequence.startFrame}
                frameNames={frameNames}
                disabled={stale}
                colors={controlColors}
                onCommitYaml={commitFromUi}
                onPreviewMutate={handlePreviewMutate}
                onSeekFrame={seek}
              />
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, textAlign: 'center', fontSize: 12, color: c.muted }}>
                {uiTab === 'camera' ? 'Camera' : 'Models'} tab coming next (Objects tab built first for review).
              </div>
            )}
          </div>
        )}

        {error && (
          <div style={{ maxHeight: 90, overflow: 'auto', padding: '8px 12px', background: c.errorBg, color: c.errorText, fontSize: 12, whiteSpace: 'pre-wrap' }}>
            {error}
          </div>
        )}
      </section>

      <main
        onPointerDown={blurLeftEditor}
        style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: c.mainBg }}
      >
        <div style={{ height: 44, flex: '0 0 44px', display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px', borderBottom: `1px solid ${c.border}` }}>
          <span style={{ fontSize: 12, color: c.muted }}>Theme</span>
          <div style={{ display: 'inline-flex', border: `1px solid ${c.border}`, borderRadius: 6, overflow: 'hidden' }}>
            {(['dark', 'light'] as const).map((option) => {
              const active = mode === option;
              return (
                <button
                  key={option}
                  onClick={() => setMode(option)}
                  title={`Switch to ${option} mode`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    fontSize: 12,
                    cursor: 'pointer',
                    border: 0,
                    background: active ? c.segmentActiveBg : c.segmentBg,
                    color: active ? c.segmentActiveText : c.buttonText,
                  }}
                >
                  {option === 'dark' ? <MoonIcon /> : <SunIcon />}
                  {option === 'dark' ? 'Dark' : 'Light'}
                </button>
              );
            })}
          </div>
          {stale && lastGood && (
            <span
              title="Preview out of date — showing the last valid document"
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: c.muted }}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: c.playhead }} />
              Preview out of date
            </span>
          )}
        </div>

        {lastGood ? (
          <>
            <div style={{ flex: '1 1 62%', minHeight: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px 16px' }}>
              <Player
                ref={playerRef}
                component={Preview}
                inputProps={playerInputProps}
                durationInFrames={durationInFrames}
                fps={FPS}
                compositionWidth={1280}
                compositionHeight={720}
                loop
                style={{ width: '100%', maxHeight: '100%', aspectRatio: '16 / 9' }}
              />
            </div>

            <section style={{ flex: '0 0 34%', minHeight: 170, borderTop: `1px solid ${c.border}`, background: c.timelineBg, display: 'flex', flexDirection: 'column' }}>
              <div style={{ height: 38, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', borderBottom: `1px solid ${c.subtle}` }}>
                <button
                  onClick={() => playerRef.current?.toggle()}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  style={{ width: 28, height: 28, border: `1px solid ${c.buttonBorder}`, borderRadius: 4, background: c.buttonBg, color: c.text }}
                >
                  {isPlaying ? 'II' : '▶'}
                </button>
                <button
                  onClick={() => seek(0)}
                  aria-label="Go to start"
                  style={{ width: 28, height: 28, border: `1px solid ${c.buttonBorder}`, borderRadius: 4, background: c.buttonBg, color: c.text }}
                >
                  |◀
                </button>
                <span style={{ font: '12px Consolas, Monaco, monospace', color: c.timeText }}>
                  {String(Math.floor(currentFrame / FPS)).padStart(2, '0')}:{String(currentFrame % FPS).padStart(2, '0')} / {String(Math.floor(durationInFrames / FPS)).padStart(2, '0')}:{String(durationInFrames % FPS).padStart(2, '0')}
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: c.muted }}>{durationInFrames} frames · {FPS} fps</span>
              </div>

              <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '120px 1fr', overflow: 'hidden' }}>
                <div style={{ borderRight: `1px solid ${c.subtle}`, background: c.trackLabelBg, overflow: 'hidden' }}>
                  <div style={{ height: 24, borderBottom: `1px solid ${c.subtle}`, padding: '6px 8px 0', fontSize: 11, color: c.muted }}>TRACKS</div>
                  {timeline.sequences.map((item, index) => (
                    <div key={`sequence-label-${index}`} style={{ height: 30, display: 'flex', alignItems: 'center', padding: '0 8px', borderBottom: `1px solid ${c.trackRowBorder}`, fontSize: 12 }}>
                      Sequence
                    </div>
                  ))}
                  {timeline.objectTracks.map((track) => (
                    <div key={track.name} style={{ height: 30, display: 'flex', alignItems: 'center', padding: '0 8px', borderBottom: `1px solid ${c.trackRowBorder}`, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {track.name}
                    </div>
                  ))}
                </div>

                <div
                  ref={laneRef}
                  onPointerDown={(event) => {
                    blurLeftEditor();
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    seekFromPointer(event);
                  }}
                  onPointerMove={(event) => {
                    if (event.buttons === 1) seekFromPointer(event);
                  }}
                  style={{ position: 'relative', overflowX: 'hidden', overflowY: 'auto', cursor: 'crosshair', touchAction: 'none', background: c.laneBg, userSelect: 'none', WebkitUserSelect: 'none' }}
                >
                  <div style={{ height: 24, position: 'relative', borderBottom: `1px solid ${c.rulerBorder}`, background: c.rulerBg }}>
                    {ticks.map((frame) => (
                      <span
                        key={frame}
                        style={{ position: 'absolute', left: `${(frame / durationInFrames) * 100}%`, top: 5, borderLeft: `1px solid ${c.tickBorder}`, paddingLeft: 4, fontSize: 9, color: c.muted, height: 18 }}
                      >
                        {(frame / FPS).toFixed(frame % FPS === 0 ? 0 : 1)}s
                      </span>
                    ))}
                  </div>

                  {timeline.sequences.map((item, index) => (
                    <div key={`sequence-track-${index}`} style={{ height: 30, position: 'relative', borderBottom: `1px solid ${c.trackRowBorder}` }}>
                      <div
                        title={item.label}
                        style={{
                          position: 'absolute',
                          left: `${(item.start / durationInFrames) * 100}%`,
                          width: `${(item.duration / durationInFrames) * 100}%`,
                          top: 5,
                          height: 20,
                          borderRadius: 3,
                          background: index % 2 === 0 ? c.sequenceA : c.sequenceB,
                          border: '1px solid rgba(255,255,255,.12)',
                          fontSize: 10,
                          lineHeight: '18px',
                          padding: '0 6px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                        }}
                      >
                        {item.label}
                      </div>
                    </div>
                  ))}

                  {timeline.objectTracks.map((track) => (
                    <div key={`track-${track.name}`} style={{ height: 30, position: 'relative', borderBottom: `1px solid ${c.trackRowBorder}` }}>
                      {track.clips.map((clip, index) => (
                        <div
                          key={`${track.name}-${index}`}
                          style={{
                            position: 'absolute',
                            left: `${(clip.start / durationInFrames) * 100}%`,
                            width: `${(clip.duration / durationInFrames) * 100}%`,
                            top: 7,
                            height: 16,
                            borderRadius: 2,
                            background: c.objectClip,
                            border: '1px solid rgba(255,255,255,.1)',
                          }}
                        />
                      ))}
                    </div>
                  ))}

                  <div
                    style={{
                      position: 'absolute',
                      left: `${(currentFrame / durationInFrames) * 100}%`,
                      top: 0,
                      bottom: 0,
                      width: 1,
                      background: c.playhead,
                      pointerEvents: 'none',
                      zIndex: 5,
                    }}
                  >
                    <div style={{ width: 9, height: 9, marginLeft: -4, background: c.playhead, clipPath: 'polygon(0 0,100% 0,100% 55%,50% 100%,0 55%)' }} />
                  </div>
                </div>
              </div>
            </section>
          </>
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: c.muted }}>Fix the YAML to preview</div>
        )}
      </main>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<EditorApp />);
