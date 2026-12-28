import React, { useMemo, useState } from 'react';
import {
  ObjectDefData,
  ObjectKeyframeData,
  SequenceEventData,
  Vec3,
  addObjectInYaml,
  addObjectKeyframeInYaml,
  buildNextObjectKeyframe,
  createNewObject,
  deleteObjectInYaml,
  deleteObjectKeyframeInYaml,
  duplicateObjectInYaml,
  getEventTimeFactor,
  makeUniqueId,
  roundClean,
  setObjectIdInYaml,
  setObjectInitialPathInYaml,
  setObjectKeyframeFieldInYaml,
} from './yamlOps';
import { ControlColors, SliderField } from './SliderField';

type KfPropKey = 'Position' | 'Scale' | 'Alpha' | 'Rotation' | 'Frame' | 'Flip';
const KF_PROPS: KfPropKey[] = ['Position', 'Scale', 'Alpha', 'Rotation', 'Frame', 'Flip'];

const FRAME_DATALIST_ID = 'race-atlas-frame-names';

interface ObjectsPanelProps {
  source: string;
  event: SequenceEventData;
  seqIndex: number;
  seqStartFrame: number;
  frameNames: Set<string> | null;
  disabled: boolean;
  colors: ControlColors;
  onCommitYaml: (nextSource: string) => void;
  /** Live preview update (does not rewrite YAML). Pass null to clear override. */
  onPreviewMutate: (mutator: ((draft: any) => void) | null) => void;
  onSeekFrame: (frame: number) => void;
}

function getTracks(obj: ObjectDefData): { parallel: boolean; tracks: ObjectKeyframeData[][] } {
  const kfs = obj.Keyframes;
  if (!Array.isArray(kfs) || kfs.length === 0) {
    return { parallel: false, tracks: [[]] };
  }
  if (Array.isArray(kfs[0])) {
    return { parallel: true, tracks: kfs as ObjectKeyframeData[][] };
  }
  return { parallel: false, tracks: [kfs as ObjectKeyframeData[]] };
}

function rotationAsVec3(rot: number | Vec3 | undefined): { x: number; y: number; z: number } {
  if (typeof rot === 'number') return { x: 0, y: 0, z: rot };
  if (rot && typeof rot === 'object') {
    return {
      x: typeof rot.x === 'number' ? rot.x : 0,
      y: typeof rot.y === 'number' ? rot.y : 0,
      z: typeof rot.z === 'number' ? rot.z : 0,
    };
  }
  return { x: 0, y: 0, z: 0 };
}

const smallBtnStyle = (colors: ControlColors, disabled: boolean, danger = false): React.CSSProperties => ({
  padding: '2px 7px',
  fontSize: 11,
  borderRadius: 4,
  border: `1px solid ${danger ? colors.danger : colors.buttonBorder}`,
  background: danger ? colors.dangerBg : colors.buttonBg,
  color: danger ? colors.danger : colors.text,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.5 : 1,
});

const labelInputStyle = (colors: ControlColors, disabled: boolean): React.CSSProperties => ({
  padding: '3px 6px',
  fontSize: 11,
  fontFamily: 'Consolas, Monaco, monospace',
  background: colors.inputBg,
  color: colors.text,
  border: `1px solid ${colors.border}`,
  borderRadius: 4,
  minWidth: 0,
  width: '100%',
  opacity: disabled ? 0.5 : 1,
});

export const ObjectsPanel: React.FC<ObjectsPanelProps> = ({
  source,
  event,
  seqIndex,
  seqStartFrame,
  frameNames,
  disabled,
  colors,
  onCommitYaml,
  onPreviewMutate,
  onSeekFrame,
}) => {
  const objects = event.Objects ?? [];
  const timeFactor = useMemo(() => getEventTimeFactor(event), [event]);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({ 0: true });
  const [expandedKf, setExpandedKf] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const frameOptions = useMemo(
    () => (frameNames ? Array.from(frameNames).sort() : []),
    [frameNames],
  );

  const existingIds = useMemo(() => new Set(objects.map((o) => o.ID)), [objects]);

  const toggleCard = (idx: number) =>
    setExpanded((prev) => ({ ...prev, [idx]: !prev[idx] }));

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2200);
  };

  const handleAddObject = () => {
    if (disabled) return;
    const newObj = createNewObject(event, existingIds);
    const next = addObjectInYaml(source, seqIndex, newObj);
    onCommitYaml(next);
    setExpanded((prev) => ({ ...prev, [objects.length]: true }));
  };

  const handleDuplicateObject = (objIndex: number) => {
    if (disabled) return;
    const original = objects[objIndex];
    if (!original) return;
    const newId = makeUniqueId(`${original.ID}_copy`, existingIds);
    const next = duplicateObjectInYaml(source, seqIndex, objIndex, newId);
    onCommitYaml(next);
    setExpanded((prev) => ({ ...prev, [objIndex + 1]: true }));
  };

  const handleDeleteObject = (objIndex: number) => {
    if (disabled) return;
    const next = deleteObjectInYaml(source, seqIndex, objIndex);
    onCommitYaml(next);
  };

  const commitInitial = (objIndex: number, path: (string | number)[], value: unknown) => {
    onPreviewMutate(null);
    onCommitYaml(setObjectInitialPathInYaml(source, seqIndex, objIndex, path, value));
  };

  const previewInitial = (objIndex: number, path: (string | number)[], value: unknown) => {
    onPreviewMutate((draft) => {
      const obj = draft?.Sequence?.[seqIndex]?.Objects?.[objIndex];
      if (!obj) return;
      obj.Initial = obj.Initial ?? {};
      let target = obj.Initial;
      for (let i = 0; i < path.length - 1; i++) {
        const k = path[i];
        if (!target[k] || typeof target[k] !== 'object') target[k] = {};
        target = target[k];
      }
      target[path[path.length - 1]] = value;
    });
  };

  const commitKfField = (
    objIndex: number,
    trackIndex: number | null,
    kfIndex: number,
    path: (string | number)[],
    value: unknown,
  ) => {
    onPreviewMutate(null);
    onCommitYaml(setObjectKeyframeFieldInYaml(source, seqIndex, objIndex, trackIndex, kfIndex, path, value));
  };

  const previewKfField = (
    objIndex: number,
    trackIndex: number | null,
    kfIndex: number,
    path: (string | number)[],
    value: unknown,
  ) => {
    onPreviewMutate((draft) => {
      const obj = draft?.Sequence?.[seqIndex]?.Objects?.[objIndex];
      const kf = trackIndex === null ? obj?.Keyframes?.[kfIndex] : obj?.Keyframes?.[trackIndex]?.[kfIndex];
      if (!kf) return;
      let target = kf;
      for (let i = 0; i < path.length - 1; i++) {
        const k = path[i];
        if (!target[k] || typeof target[k] !== 'object') target[k] = {};
        target = target[k];
      }
      target[path[path.length - 1]] = value;
    });
  };

  const handleAddKf = (objIndex: number, trackIndex: number | null, track: ObjectKeyframeData[]) => {
    if (disabled) return;
    const obj = objects[objIndex];
    if (!obj) return;
    const newKf = buildNextObjectKeyframe(obj, track, timeFactor);
    if (!newKf) {
      showNotice('Cannot add keyframe: duplicate time at end of sequence (1.0).');
      return;
    }
    const next = addObjectKeyframeInYaml(source, seqIndex, objIndex, trackIndex, newKf);
    onCommitYaml(next);
    const key = `${objIndex}-${trackIndex ?? 'flat'}-${track.length}`;
    setExpandedKf((prev) => ({ ...prev, [key]: true }));
  };

  const defaultValueForKfProp = (obj: ObjectDefData, prop: KfPropKey): unknown => {
    const init = obj.Initial ?? {};
    switch (prop) {
      case 'Position':
        return { x: init.pos?.x ?? 0, y: init.pos?.y ?? 0, z: init.pos?.z ?? 0 };
      case 'Scale':
        return init.scale ?? 1;
      case 'Alpha':
        return init.alpha ?? 1;
      case 'Rotation':
        return rotationAsVec3(init.rotation);
      case 'Frame':
        return init.frame ?? frameOptions[0] ?? 'frame';
      case 'Flip':
        return init.flip ?? false;
    }
  };

  const seekToFraction = (fraction: number) => {
    const dur = Number(event.Duration);
    if (!Number.isFinite(dur) || dur <= 0) return;
    const localFrame = Math.max(0, Math.min(dur - 1, Math.round(fraction * (dur - 1))));
    onSeekFrame(seqStartFrame + localFrame);
  };

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {frameOptions.length > 0 && (
        <datalist id={FRAME_DATALIST_ID}>
          {frameOptions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 11, color: colors.muted }}>
          {objects.length} object{objects.length === 1 ? '' : 's'} · {event.EventID}
          {event.Normalize ? ` (Normalized ×${roundClean(timeFactor, 2)})` : ''}
        </div>
        <button onClick={handleAddObject} disabled={disabled} style={smallBtnStyle(colors, disabled)}>
          + Add Object
        </button>
      </div>

      {notice && (
        <div style={{ fontSize: 11, color: colors.danger, background: colors.dangerBg, borderRadius: 4, padding: '4px 8px' }}>
          {notice}
        </div>
      )}

      {objects.length === 0 && (
        <div style={{ fontSize: 12, color: colors.muted, padding: '16px 8px', textAlign: 'center', border: `1px dashed ${colors.border}`, borderRadius: 6 }}>
          No objects in this sequence yet. Click “+ Add Object” to create one.
        </div>
      )}

      {objects.map((obj, objIndex) => {
        const isOpen = !!expanded[objIndex];
        const init = obj.Initial ?? {};
        const initPos = { x: init.pos?.x ?? 0, y: init.pos?.y ?? 0, z: init.pos?.z ?? 0 };
        const initRot = rotationAsVec3(init.rotation);
        const initScale = init.scale ?? 1;
        const initAlpha = init.alpha ?? 1;
        const { parallel, tracks } = getTracks(obj);
        const totalKfs = tracks.reduce((sum, t) => sum + t.length, 0);

        return (
          <div
            key={`obj-${objIndex}-${obj.ID}`}
            style={{
              border: `1px solid ${colors.border}`,
              borderRadius: 6,
              background: colors.surfaceBg,
              overflow: 'hidden',
            }}
          >
            {/* Collapsible card header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 8px',
                cursor: 'pointer',
                borderBottom: isOpen ? `1px solid ${colors.border}` : 'none',
              }}
              onClick={() => toggleCard(objIndex)}
            >
              <span style={{ fontSize: 10, color: colors.muted, width: 12 }}>{isOpen ? '▼' : '▶'}</span>
              <strong style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {obj.ID}
              </strong>
              <span
                style={{
                  fontSize: 10,
                  color: init.frame ? colors.muted : colors.danger,
                  padding: '1px 5px',
                  borderRadius: 3,
                  border: `1px solid ${init.frame ? colors.border : colors.danger}`,
                  whiteSpace: 'nowrap',
                }}
                title={init.frame ? `Frame: ${init.frame}` : 'Frame is unset — placeholder'}
              >
                {init.frame ?? 'No frame'}
              </span>
              <span style={{ fontSize: 10, color: colors.muted, marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                {totalKfs} kf
              </span>
              <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                <button
                  onClick={() => handleDuplicateObject(objIndex)}
                  disabled={disabled}
                  title="Duplicate object"
                  style={smallBtnStyle(colors, disabled)}
                >
                  Duplicate
                </button>
                <button
                  onClick={() => handleDeleteObject(objIndex)}
                  disabled={disabled}
                  title="Delete object"
                  style={smallBtnStyle(colors, disabled, true)}
                >
                  Delete
                </button>
              </div>
            </div>

            {isOpen && (
              <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* ID + Frame */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10, color: colors.muted }}>ID</span>
                    <input
                      type="text"
                      defaultValue={obj.ID}
                      key={`id-${objIndex}-${obj.ID}`}
                      disabled={disabled}
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val && val !== obj.ID) {
                          onCommitYaml(setObjectIdInYaml(source, seqIndex, objIndex, val));
                        } else {
                          e.target.value = obj.ID;
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      style={labelInputStyle(colors, disabled)}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10, color: colors.muted }}>Frame</span>
                    <input
                      type="text"
                      list={frameOptions.length > 0 ? FRAME_DATALIST_ID : undefined}
                      placeholder="Unset (placeholder)"
                      defaultValue={init.frame ?? ''}
                      key={`frame-${objIndex}-${init.frame ?? ''}`}
                      disabled={disabled}
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val === '') {
                          if (init.frame !== undefined) commitInitial(objIndex, ['frame'], undefined);
                        } else if (val !== init.frame) {
                          commitInitial(objIndex, ['frame'], val);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      style={labelInputStyle(colors, disabled)}
                    />
                  </label>
                </div>

                {/* Initial */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: colors.muted }}>Initial</span>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: colors.muted }}>
                      <input
                        type="checkbox"
                        checked={!!init.flip}
                        disabled={disabled}
                        onChange={(e) => commitInitial(objIndex, ['flip'], e.target.checked)}
                      />
                      Flip
                    </label>
                  </div>
                  <SliderField
                    label="pos.x"
                    value={initPos.x}
                    min={-200}
                    max={200}
                    step={1}
                    disabled={disabled}
                    colors={colors}
                    onPreview={(v) => previewInitial(objIndex, ['pos', 'x'], v)}
                    onCommit={(v) => commitInitial(objIndex, ['pos', 'x'], v)}
                  />
                  <SliderField
                    label="pos.y"
                    value={initPos.y}
                    min={-100000}
                    max={100000}
                    step={100}
                    disabled={disabled}
                    colors={colors}
                    onPreview={(v) => previewInitial(objIndex, ['pos', 'y'], v)}
                    onCommit={(v) => commitInitial(objIndex, ['pos', 'y'], v)}
                  />
                  <SliderField
                    label="pos.z"
                    value={initPos.z}
                    min={-50000}
                    max={100000}
                    step={100}
                    disabled={disabled}
                    colors={colors}
                    onPreview={(v) => previewInitial(objIndex, ['pos', 'z'], v)}
                    onCommit={(v) => commitInitial(objIndex, ['pos', 'z'], v)}
                  />
                  <SliderField
                    label="scale"
                    value={initScale}
                    min={0}
                    max={500}
                    step={1}
                    disabled={disabled}
                    colors={colors}
                    onPreview={(v) => previewInitial(objIndex, ['scale'], v)}
                    onCommit={(v) => commitInitial(objIndex, ['scale'], v)}
                  />
                  <SliderField
                    label="alpha"
                    value={initAlpha}
                    min={0}
                    max={1}
                    step={0.05}
                    clamp
                    disabled={disabled}
                    colors={colors}
                    onPreview={(v) => previewInitial(objIndex, ['alpha'], v)}
                    onCommit={(v) => commitInitial(objIndex, ['alpha'], v)}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                    <span style={{ fontSize: 10, color: colors.muted }}>Rotation (deg)</span>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                      {(['x', 'y', 'z'] as const).map((axis) => (
                        <label key={axis} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: colors.muted }}>
                          {axis}
                          <input
                            type="number"
                            step="any"
                            defaultValue={initRot[axis]}
                            key={`rot-${objIndex}-${axis}-${initRot[axis]}`}
                            disabled={disabled}
                            onBlur={(e) => {
                              const parsed = parseFloat(e.target.value);
                              if (!Number.isFinite(parsed)) {
                                e.target.value = String(initRot[axis]);
                                return;
                              }
                              if (parsed !== initRot[axis]) {
                                const nextRot = { ...initRot, [axis]: parsed };
                                commitInitial(objIndex, ['rotation'], nextRot);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                            style={labelInputStyle(colors, disabled)}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Keyframes */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: `1px solid ${colors.border}`, paddingTop: 8 }}>
                  {tracks.map((track, tIdx) => {
                    const trackIndex = parallel ? tIdx : null;
                    const existingTimes = new Set(track.map((k) => roundClean(k.Time, 4)));

                    return (
                      <div key={`track-${objIndex}-${tIdx}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: colors.muted }}>
                            {parallel ? `Keyframes · Track ${tIdx + 1}` : 'Keyframes'}
                          </span>
                          <button
                            onClick={() => handleAddKf(objIndex, trackIndex, track)}
                            disabled={disabled}
                            title={track.length === 0 ? 'Add keyframe at 0 copying Initial' : 'Copy last keyframe at +0.01'}
                            style={smallBtnStyle(colors, disabled)}
                          >
                            +
                          </button>
                        </div>

                        {track.length === 0 && (
                          <div style={{ fontSize: 11, color: colors.muted, fontStyle: 'italic' }}>
                            No keyframes yet. Click + to copy Initial at t=0.
                          </div>
                        )}

                        {track.map((kf, kfIndex) => {
                          const kfKey = `${objIndex}-${trackIndex ?? 'flat'}-${kfIndex}`;
                          const isKfOpen = !!expandedKf[kfKey];
                          const fraction = timeFactor > 0 ? roundClean(kf.Time / timeFactor, 4) : roundClean(kf.Time, 4);
                          const presentProps = KF_PROPS.filter((p) => kf[p] !== undefined);
                          const missingProps = KF_PROPS.filter((p) => kf[p] === undefined);
                          const kfRot = rotationAsVec3(kf.Rotation);
                          const kfPos = {
                            x: kf.Position?.x ?? initPos.x,
                            y: kf.Position?.y ?? initPos.y,
                            z: kf.Position?.z ?? initPos.z,
                          };

                          return (
                            <div
                              key={kfKey}
                              style={{
                                border: `1px solid ${colors.border}`,
                                borderRadius: 4,
                                background: colors.inputBg,
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                onClick={() => {
                                  seekToFraction(fraction);
                                  setExpandedKf((prev) => ({ ...prev, [kfKey]: !prev[kfKey] }));
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  padding: '4px 6px',
                                  cursor: 'pointer',
                                  fontSize: 11,
                                }}
                                title="Click to seek preview and expand"
                              >
                                <span style={{ fontSize: 9, color: colors.muted }}>{isKfOpen ? '▼' : '▶'}</span>
                                <span style={{ fontFamily: 'Consolas, Monaco, monospace' }}>
                                  t={fraction.toFixed(3)}
                                </span>
                                <span style={{ fontSize: 10, color: colors.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {presentProps.join(', ') || 'empty'}
                                </span>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (disabled) return;
                                    onCommitYaml(deleteObjectKeyframeInYaml(source, seqIndex, objIndex, trackIndex, kfIndex));
                                  }}
                                  disabled={disabled}
                                  title="Delete keyframe"
                                  style={{ ...smallBtnStyle(colors, disabled, true), marginLeft: 'auto', padding: '0 5px' }}
                                >
                                  ×
                                </button>
                              </div>

                              {isKfOpen && (
                                <div style={{ padding: '6px 8px', borderTop: `1px solid ${colors.border}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  <SliderField
                                    label="time"
                                    value={fraction}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    clamp
                                    disabled={disabled}
                                    colors={colors}
                                    onPreview={(f) => {
                                      seekToFraction(f);
                                    }}
                                    validateCommit={(f) => {
                                      const fileTime = roundClean(f * timeFactor, 4);
                                      if (fileTime === roundClean(kf.Time, 4)) return false;
                                      if (existingTimes.has(fileTime)) {
                                        showNotice(`Duplicate keyframe time ${f.toFixed(3)}.`);
                                        return false;
                                      }
                                      return true;
                                    }}
                                    onCommit={(f) => {
                                      const fileTime = roundClean(f * timeFactor, 4);
                                      commitKfField(objIndex, trackIndex, kfIndex, ['Time'], fileTime);
                                      seekToFraction(f);
                                    }}
                                  />

                                  {/* Property editors */}
                                  {kf.Position !== undefined && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 10, color: colors.muted }}>Position</span>
                                        <button
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Position'], undefined)}
                                          disabled={disabled}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <SliderField
                                        label="x"
                                        value={kfPos.x}
                                        min={-200}
                                        max={200}
                                        step={1}
                                        disabled={disabled}
                                        colors={colors}
                                        onPreview={(v) => previewKfField(objIndex, trackIndex, kfIndex, ['Position', 'x'], v)}
                                        onCommit={(v) => commitKfField(objIndex, trackIndex, kfIndex, ['Position', 'x'], v)}
                                      />
                                      <SliderField
                                        label="y"
                                        value={kfPos.y}
                                        min={-100000}
                                        max={100000}
                                        step={100}
                                        disabled={disabled}
                                        colors={colors}
                                        onPreview={(v) => previewKfField(objIndex, trackIndex, kfIndex, ['Position', 'y'], v)}
                                        onCommit={(v) => commitKfField(objIndex, trackIndex, kfIndex, ['Position', 'y'], v)}
                                      />
                                      <SliderField
                                        label="z"
                                        value={kfPos.z}
                                        min={-50000}
                                        max={100000}
                                        step={100}
                                        disabled={disabled}
                                        colors={colors}
                                        onPreview={(v) => previewKfField(objIndex, trackIndex, kfIndex, ['Position', 'z'], v)}
                                        onCommit={(v) => commitKfField(objIndex, trackIndex, kfIndex, ['Position', 'z'], v)}
                                      />
                                    </div>
                                  )}

                                  {kf.Scale !== undefined && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 10, color: colors.muted }}>Scale</span>
                                        <button
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Scale'], undefined)}
                                          disabled={disabled}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <SliderField
                                        label="scale"
                                        value={kf.Scale}
                                        min={0}
                                        max={500}
                                        step={1}
                                        disabled={disabled}
                                        colors={colors}
                                        onPreview={(v) => previewKfField(objIndex, trackIndex, kfIndex, ['Scale'], v)}
                                        onCommit={(v) => commitKfField(objIndex, trackIndex, kfIndex, ['Scale'], v)}
                                      />
                                    </div>
                                  )}

                                  {kf.Alpha !== undefined && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 10, color: colors.muted }}>Alpha</span>
                                        <button
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Alpha'], undefined)}
                                          disabled={disabled}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <SliderField
                                        label="alpha"
                                        value={kf.Alpha}
                                        min={0}
                                        max={1}
                                        step={0.05}
                                        clamp
                                        disabled={disabled}
                                        colors={colors}
                                        onPreview={(v) => previewKfField(objIndex, trackIndex, kfIndex, ['Alpha'], v)}
                                        onCommit={(v) => commitKfField(objIndex, trackIndex, kfIndex, ['Alpha'], v)}
                                      />
                                    </div>
                                  )}

                                  {kf.Rotation !== undefined && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 10, color: colors.muted }}>Rotation (deg)</span>
                                        <button
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Rotation'], undefined)}
                                          disabled={disabled}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                                        {(['x', 'y', 'z'] as const).map((axis) => (
                                          <label key={axis} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: colors.muted }}>
                                            {axis}
                                            <input
                                              type="number"
                                              step="any"
                                              defaultValue={kfRot[axis]}
                                              key={`kfrot-${kfKey}-${axis}-${kfRot[axis]}`}
                                              disabled={disabled}
                                              onBlur={(e) => {
                                                const parsed = parseFloat(e.target.value);
                                                if (!Number.isFinite(parsed)) {
                                                  e.target.value = String(kfRot[axis]);
                                                  return;
                                                }
                                                if (parsed !== kfRot[axis]) {
                                                  commitKfField(objIndex, trackIndex, kfIndex, ['Rotation'], {
                                                    ...kfRot,
                                                    [axis]: parsed,
                                                  });
                                                }
                                              }}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                              }}
                                              style={labelInputStyle(colors, disabled)}
                                            />
                                          </label>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {kf.Frame !== undefined && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 10, color: colors.muted }}>Frame</span>
                                        <button
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Frame'], undefined)}
                                          disabled={disabled}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <input
                                        type="text"
                                        list={frameOptions.length > 0 ? FRAME_DATALIST_ID : undefined}
                                        defaultValue={kf.Frame}
                                        key={`kfframe-${kfKey}-${kf.Frame}`}
                                        disabled={disabled}
                                        onBlur={(e) => {
                                          const val = e.target.value.trim();
                                          if (val && val !== kf.Frame) {
                                            commitKfField(objIndex, trackIndex, kfIndex, ['Frame'], val);
                                          } else {
                                            e.target.value = kf.Frame ?? '';
                                          }
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                        }}
                                        style={labelInputStyle(colors, disabled)}
                                      />
                                    </div>
                                  )}

                                  {kf.Flip !== undefined && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: colors.text }}>
                                        <input
                                          type="checkbox"
                                          checked={!!kf.Flip}
                                          disabled={disabled}
                                          onChange={(e) => commitKfField(objIndex, trackIndex, kfIndex, ['Flip'], e.target.checked)}
                                        />
                                        Flip
                                      </label>
                                      <button
                                        onClick={() => commitKfField(objIndex, trackIndex, kfIndex, ['Flip'], undefined)}
                                        disabled={disabled}
                                        style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '0 5px' }}
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  )}

                                  {/* Re-add removed properties */}
                                  {missingProps.length > 0 && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 4, borderTop: `1px dashed ${colors.border}` }}>
                                      {missingProps.map((prop) => (
                                        <button
                                          key={prop}
                                          disabled={disabled}
                                          onClick={() => commitKfField(objIndex, trackIndex, kfIndex, [prop], defaultValueForKfProp(obj, prop))}
                                          style={{ ...smallBtnStyle(colors, disabled), fontSize: 10, padding: '1px 6px' }}
                                        >
                                          + {prop}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
