import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player } from '@remotion/player';
import { AbsoluteFill } from 'remotion';
import yaml from 'js-yaml';
import { RaceScene } from './components/TransferMarket/components/Race';
import './tailwind.css';
import './fonts.css';

const STORAGE_KEY = 'scene-script-animation-yaml';
const FPS = 60;

const PLACEHOLDER_YAML = `# Basic RaceScene proof of concept
Clips:
  pulse:
    FrameDuration: 0.1
    Prefix: dot
    Frames: [1]
    Playback: Loop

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
          frame: dot
          pos:
            x: 0
            y: 0
            z: 1000
          scale: 1
        Keyframes:
          - Time: 0
            Frame: dot
            Alpha: 1
          - Time: 5
            Frame: dot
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

const EditorApp = () => {
  const [source, setSource] = useState(loadInitialYaml);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => {
    try {
      const data = yaml.load(source);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('The document must contain a YAML object.');
      }
      setError(null);
      return data;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return null;
    }
  }, [source]);

  useEffect(() => {
    if (!parsed) return;
    const timeout = window.setTimeout(() => {
      localStorage.setItem(STORAGE_KEY, source);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [parsed, source]);

  const durationInFrames = useMemo(() => {
    if (!parsed) return FPS * 5;
    const sequence = (parsed as any).Sequence;
    if (!Array.isArray(sequence)) return FPS * 5;
    return sequence.reduce((total, event) => {
      const duration = Number(event?.Duration);
      return total + (Number.isFinite(duration) && duration > 0 ? duration : 0);
    }, 0) || FPS * 5;
  }, [parsed]);

  const reset = () => {
    setSource(PLACEHOLDER_YAML);
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '42% 58%', height: '100vh', background: '#111', color: '#eee' }}>
      <section style={{ display: 'flex', flexDirection: 'column', minWidth: 0, borderRight: '1px solid #333' }}>
        <header style={{ height: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px', borderBottom: '1px solid #333' }}>
          <strong>animation.yaml</strong>
          <button onClick={reset} style={{ color: '#ddd', background: '#292929', border: '1px solid #444', borderRadius: 4, padding: '5px 8px' }}>
            Reset
          </button>
        </header>
        <textarea
          value={source}
          onChange={(event) => setSource(event.target.value)}
          spellCheck={false}
          style={{
            flex: 1,
            width: '100%',
            resize: 'none',
            border: 0,
            outline: 0,
            padding: 14,
            background: '#151515',
            color: '#d6deeb',
            font: '13px/1.55 Consolas, Monaco, monospace',
          }}
        />
        {error && (
          <div style={{ maxHeight: 90, overflow: 'auto', padding: '8px 12px', background: '#461818', color: '#ffb4b4', fontSize: 12 }}>
            {error}
          </div>
        )}
      </section>

      <main style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 0, background: '#0b0b0b', padding: 16 }}>
        {parsed ? (
          <Player
            component={Preview}
            inputProps={{ data: parsed }}
            durationInFrames={durationInFrames}
            fps={FPS}
            compositionWidth={1280}
            compositionHeight={720}
            controls
            style={{ width: '100%', maxHeight: 'calc(100vh - 32px)', aspectRatio: '16 / 9' }}
          />
        ) : (
          <div style={{ color: '#aaa' }}>Fix the YAML to preview</div>
        )}
      </main>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<EditorApp />);
