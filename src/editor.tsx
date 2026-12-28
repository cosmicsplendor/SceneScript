import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, PlayerRef } from '@remotion/player';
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
  const [currentFrame, setCurrentFrame] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const playerRef = useRef<PlayerRef>(null);
  const laneRef = useRef<HTMLDivElement>(null);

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

  const timeline = useMemo(() => {
    const sequence = parsed ? (parsed as any).Sequence : null;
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
  }, [parsed]);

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
  }, [parsed, durationInFrames]);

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

      <main style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: '#0b0b0b' }}>
        {parsed ? (
          <>
            <div style={{ flex: '1 1 58%', minHeight: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px 16px' }}>
              <Player
                ref={playerRef}
                component={Preview}
                inputProps={{ data: parsed }}
                durationInFrames={durationInFrames}
                fps={FPS}
                compositionWidth={1280}
                compositionHeight={720}
                loop
                style={{ width: '100%', maxHeight: '100%', aspectRatio: '16 / 9' }}
              />
            </div>

            <section style={{ flex: '0 0 42%', minHeight: 190, borderTop: '1px solid #333', background: '#171717', display: 'flex', flexDirection: 'column' }}>
              <div style={{ height: 38, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', borderBottom: '1px solid #303030' }}>
                <button
                  onClick={() => playerRef.current?.toggle()}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  style={{ width: 28, height: 28, border: '1px solid #464646', borderRadius: 4, background: '#242424', color: '#eee' }}
                >
                  {isPlaying ? 'II' : '▶'}
                </button>
                <button
                  onClick={() => seek(0)}
                  aria-label="Go to start"
                  style={{ width: 28, height: 28, border: '1px solid #464646', borderRadius: 4, background: '#242424', color: '#eee' }}
                >
                  |◀
                </button>
                <span style={{ font: '12px Consolas, Monaco, monospace', color: '#bbb' }}>
                  {String(Math.floor(currentFrame / FPS)).padStart(2, '0')}:{String(currentFrame % FPS).padStart(2, '0')} / {String(Math.floor(durationInFrames / FPS)).padStart(2, '0')}:{String(durationInFrames % FPS).padStart(2, '0')}
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: '#777' }}>{durationInFrames} frames · {FPS} fps</span>
              </div>

              <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '120px 1fr', overflow: 'hidden' }}>
                <div style={{ borderRight: '1px solid #303030', background: '#1b1b1b', overflow: 'hidden' }}>
                  <div style={{ height: 24, borderBottom: '1px solid #303030', padding: '6px 8px 0', fontSize: 11, color: '#777' }}>TRACKS</div>
                  {timeline.sequences.map((item, index) => (
                    <div key={`sequence-label-${index}`} style={{ height: 30, display: 'flex', alignItems: 'center', padding: '0 8px', borderBottom: '1px solid #292929', fontSize: 12 }}>
                      Sequence
                    </div>
                  ))}
                  {timeline.objectTracks.map((track) => (
                    <div key={track.name} style={{ height: 30, display: 'flex', alignItems: 'center', padding: '0 8px', borderBottom: '1px solid #292929', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {track.name}
                    </div>
                  ))}
                </div>

                <div
                  ref={laneRef}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    seekFromPointer(event);
                  }}
                  onPointerMove={(event) => {
                    if (event.buttons === 1) seekFromPointer(event);
                  }}
                  style={{ position: 'relative', overflowX: 'hidden', overflowY: 'auto', cursor: 'crosshair', touchAction: 'none', background: '#141414' }}
                >
                  <div style={{ height: 24, position: 'relative', borderBottom: '1px solid #303030', background: '#1a1a1a' }}>
                    {ticks.map((frame) => (
                      <span
                        key={frame}
                        style={{ position: 'absolute', left: `${(frame / durationInFrames) * 100}%`, top: 5, borderLeft: '1px solid #555', paddingLeft: 4, fontSize: 9, color: '#777', height: 18 }}
                      >
                        {(frame / FPS).toFixed(frame % FPS === 0 ? 0 : 1)}s
                      </span>
                    ))}
                  </div>

                  {timeline.sequences.map((item, index) => (
                    <div key={`sequence-track-${index}`} style={{ height: 30, position: 'relative', borderBottom: '1px solid #292929' }}>
                      <div
                        title={item.label}
                        style={{
                          position: 'absolute',
                          left: `${(item.start / durationInFrames) * 100}%`,
                          width: `${(item.duration / durationInFrames) * 100}%`,
                          top: 5,
                          height: 20,
                          borderRadius: 3,
                          background: index % 2 === 0 ? '#42627a' : '#5a4777',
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
                    <div key={`track-${track.name}`} style={{ height: 30, position: 'relative', borderBottom: '1px solid #292929' }}>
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
                            background: '#4a734f',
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
                      background: '#ff4d67',
                      pointerEvents: 'none',
                      zIndex: 5,
                    }}
                  >
                    <div style={{ width: 9, height: 9, marginLeft: -4, background: '#ff4d67', clipPath: 'polygon(0 0,100% 0,100% 55%,50% 100%,0 55%)' }} />
                  </div>
                </div>
              </div>
            </section>
          </>
        ) : (
          <div style={{ color: '#aaa' }}>Fix the YAML to preview</div>
        )}
      </main>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<EditorApp />);
