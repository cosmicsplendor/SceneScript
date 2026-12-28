import { parseDocument, isMap, isSeq, Document, YAMLMap, YAMLSeq } from 'yaml';

export interface Vec3 {
  x?: number;
  y?: number;
  z?: number;
}

export interface ObjectKeyframeData {
  Time: number;
  Frame?: string;
  Clip?: string;
  Position?: Vec3;
  Scale?: number;
  ScaleX?: number;
  ScaleY?: number;
  Alpha?: number;
  Brightness?: number;
  Rotation?: number | Vec3;
  Flip?: boolean;
  [key: string]: unknown;
}

export interface ObjectDefData {
  ID: string;
  Initial?: {
    frame?: string;
    pos?: Vec3;
    scale?: number;
    alpha?: number;
    rotation?: number | Vec3;
    flip?: boolean;
    [key: string]: unknown;
  };
  Keyframes?: ObjectKeyframeData[] | ObjectKeyframeData[][];
  [key: string]: unknown;
}

export interface ModelAnimationData {
  index: number;
  offset?: number;
  duration?: number;
  speed?: number;
  loop?: number | boolean;
  transition?: number;
  [key: string]: unknown;
}

export interface ModelDefData {
  ID: string;
  Initial?: {
    name?: string;
    position?: Vec3;
    rotation?: number | Vec3;
    scale?: number;
    alpha?: number;
    flip?: boolean;
    animations?: ModelAnimationData[];
    [key: string]: unknown;
  };
  Keyframes?: ObjectKeyframeData[] | ObjectKeyframeData[][];
  [key: string]: unknown;
}

export interface CameraKeyframeData {
  x?: number;
  y?: number;
  z?: number;
  fov?: number;
  [key: string]: unknown;
}

export interface SequenceEventData {
  EventID: string;
  Duration: number;
  Normalize?: boolean;
  Camera?: {
    Keyframes?: Record<string, CameraKeyframeData>;
    [key: string]: unknown;
  };
  Objects?: ObjectDefData[];
  Models?: ModelDefData[];
  [key: string]: unknown;
}

/** Fast deterministic FNV-1a 32-bit hash for change/autosave checks. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Round to avoid floating-point noise like 0.30000000000000004 in YAML. */
export function roundClean(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Return the index and data of the Sequence entry matching top-level StartSequence. */
export function getActiveSequence(data: any): {
  index: number;
  event: SequenceEventData | null;
  startFrame: number;
} {
  if (!data || !Array.isArray(data.Sequence)) {
    return { index: -1, event: null, startFrame: 0 };
  }
  const startId = data.StartSequence;
  if (!startId) {
    return { index: -1, event: null, startFrame: 0 };
  }
  let startFrame = 0;
  for (let i = 0; i < data.Sequence.length; i++) {
    const evt = data.Sequence[i];
    if (evt?.EventID === startId) {
      return { index: i, event: evt, startFrame };
    }
    const dur = Number(evt?.Duration);
    if (Number.isFinite(dur) && dur > 0) startFrame += dur;
  }
  return { index: -1, event: null, startFrame: 0 };
}

/**
 * Computes the unit conversion factor between file Time units and normalized [0, 1] fraction.
 * Matches `renormalizeKeyframeTimes` in AnimState/helpers.tsx.
 */
export function getEventTimeFactor(event: SequenceEventData | null): number {
  if (!event || !event.Normalize) return 1;
  let maxTime = 0;
  if (event.Camera?.Keyframes) {
    for (const k of Object.keys(event.Camera.Keyframes)) {
      const t = parseFloat(k);
      if (Number.isFinite(t)) maxTime = Math.max(maxTime, t);
    }
  }
  const visitKeyframes = (kf: unknown) => {
    if (!Array.isArray(kf) || kf.length === 0) return;
    const tracks = Array.isArray(kf[0]) ? (kf as ObjectKeyframeData[][]) : [kf as ObjectKeyframeData[]];
    for (const track of tracks) {
      for (const item of track) {
        if (typeof item?.Time === 'number' && Number.isFinite(item.Time)) {
          maxTime = Math.max(maxTime, item.Time);
        }
      }
    }
  };
  for (const obj of event.Objects ?? []) visitKeyframes(obj.Keyframes);
  for (const model of event.Models ?? []) visitKeyframes(model.Keyframes);
  return maxTime > 0 ? maxTime : 1;
}

/** Returns the first camera keyframe's { x, y, z } sorted chronologically. */
export function getFirstCameraPosition(event: SequenceEventData | null): { x: number; y: number; z: number } {
  const kfs = event?.Camera?.Keyframes;
  if (!kfs || typeof kfs !== 'object') return { x: 0, y: 0, z: 0 };
  const keys = Object.keys(kfs).sort((a, b) => parseFloat(a) - parseFloat(b));
  if (keys.length === 0) return { x: 0, y: 0, z: 0 };
  const first = kfs[keys[0]] ?? {};
  return {
    x: typeof first.x === 'number' && Number.isFinite(first.x) ? first.x : 0,
    y: typeof first.y === 'number' && Number.isFinite(first.y) ? first.y : 0,
    z: typeof first.z === 'number' && Number.isFinite(first.z) ? first.z : 0,
  };
}

/** Generate a unique ID within an existing list of IDs. */
export function makeUniqueId(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let n = 1;
  while (existing.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** Apply a mutator function to a parsed YAML Document and stringify, preserving comments & unknown fields. */
export function editYamlDocument(source: string, mutate: (doc: Document) => void): string {
  const doc = parseDocument(source, { keepSourceTokens: false });
  mutate(doc);
  return doc.toString({ lineWidth: 0 });
}

function getSequenceNode(doc: Document, seqIndex: number): YAMLMap | null {
  const seq = doc.get('Sequence', true);
  if (!isSeq(seq)) return null;
  const node = seq.get(seqIndex, true);
  return isMap(node) ? node : null;
}

function ensureObjectsSeq(doc: Document, seqIndex: number): YAMLSeq | null {
  const seqNode = getSequenceNode(doc, seqIndex);
  if (!seqNode) return null;
  let objects = seqNode.get('Objects', true);
  if (!isSeq(objects)) {
    const newSeq = doc.createNode([]) as YAMLSeq;
    seqNode.set('Objects', newSeq);
    objects = newSeq;
  }
  return isSeq(objects) ? objects : null;
}

function getObjectNode(doc: Document, seqIndex: number, objIndex: number): YAMLMap | null {
  const objects = getSequenceNode(doc, seqIndex)?.get('Objects', true);
  if (!isSeq(objects)) return null;
  const node = objects.get(objIndex, true);
  return isMap(node) ? node : null;
}

export function addObjectInYaml(source: string, seqIndex: number, newObj: ObjectDefData): string {
  return editYamlDocument(source, (doc) => {
    const objects = ensureObjectsSeq(doc, seqIndex);
    if (!objects) return;
    objects.add(doc.createNode(newObj));
  });
}

export function duplicateObjectInYaml(
  source: string,
  seqIndex: number,
  objIndex: number,
  newId: string,
): string {
  return editYamlDocument(source, (doc) => {
    const objects = ensureObjectsSeq(doc, seqIndex);
    if (!objects) return;
    const target = objects.get(objIndex, true);
    if (!isMap(target)) return;
    const cloned = target.clone() as YAMLMap;
    cloned.set('ID', newId);
    objects.items.splice(objIndex + 1, 0, cloned);
  });
}

export function deleteObjectInYaml(source: string, seqIndex: number, objIndex: number): string {
  return editYamlDocument(source, (doc) => {
    const objects = getSequenceNode(doc, seqIndex)?.get('Objects', true);
    if (!isSeq(objects)) return;
    objects.delete(objIndex);
  });
}

export function setObjectIdInYaml(source: string, seqIndex: number, objIndex: number, id: string): string {
  return editYamlDocument(source, (doc) => {
    const obj = getObjectNode(doc, seqIndex, objIndex);
    if (!obj) return;
    obj.set('ID', id);
  });
}

export function setObjectInitialPathInYaml(
  source: string,
  seqIndex: number,
  objIndex: number,
  path: (string | number)[],
  value: unknown,
): string {
  return editYamlDocument(source, (doc) => {
    const obj = getObjectNode(doc, seqIndex, objIndex);
    if (!obj) return;
    let initial = obj.get('Initial', true);
    if (!isMap(initial)) {
      const map = doc.createNode({}) as YAMLMap;
      obj.set('Initial', map);
      initial = map;
    }
    if (value === undefined) {
      doc.deleteIn(['Sequence', seqIndex, 'Objects', objIndex, 'Initial', ...path]);
    } else {
      doc.setIn(['Sequence', seqIndex, 'Objects', objIndex, 'Initial', ...path], value);
    }
  });
}

function getTrackNode(
  doc: Document,
  seqIndex: number,
  objIndex: number,
  trackIndex: number | null,
): YAMLSeq | null {
  const obj = getObjectNode(doc, seqIndex, objIndex);
  if (!obj) return null;
  let kfs = obj.get('Keyframes', true);
  if (!isSeq(kfs)) {
    const newSeq = doc.createNode([]) as YAMLSeq;
    obj.set('Keyframes', newSeq);
    kfs = newSeq;
  }
  if (!isSeq(kfs)) return null;
  if (trackIndex === null) return kfs;
  const track = kfs.get(trackIndex, true);
  return isSeq(track) ? track : null;
}

export function addObjectKeyframeInYaml(
  source: string,
  seqIndex: number,
  objIndex: number,
  trackIndex: number | null,
  newKf: ObjectKeyframeData,
): string {
  return editYamlDocument(source, (doc) => {
    const track = getTrackNode(doc, seqIndex, objIndex, trackIndex);
    if (!track) return;
    track.add(doc.createNode(newKf));
  });
}

export function deleteObjectKeyframeInYaml(
  source: string,
  seqIndex: number,
  objIndex: number,
  trackIndex: number | null,
  kfIndex: number,
): string {
  return editYamlDocument(source, (doc) => {
    const track = getTrackNode(doc, seqIndex, objIndex, trackIndex);
    if (!track) return;
    track.delete(kfIndex);
  });
}

export function setObjectKeyframeFieldInYaml(
  source: string,
  seqIndex: number,
  objIndex: number,
  trackIndex: number | null,
  kfIndex: number,
  path: (string | number)[],
  value: unknown,
): string {
  const basePath =
    trackIndex === null
      ? ['Sequence', seqIndex, 'Objects', objIndex, 'Keyframes', kfIndex]
      : ['Sequence', seqIndex, 'Objects', objIndex, 'Keyframes', trackIndex, kfIndex];
  return editYamlDocument(source, (doc) => {
    if (value === undefined) {
      doc.deleteIn([...basePath, ...path]);
    } else {
      doc.setIn([...basePath, ...path], value);
    }
  });
}

/** Build a new keyframe copying Initial (first) or last keyframe (+0.01 fraction, capped at 1). Returns null if duplicate time. */
export function buildNextObjectKeyframe(
  obj: ObjectDefData,
  existingTrack: ObjectKeyframeData[],
  timeFactor: number,
): ObjectKeyframeData | null {
  const existingTimes = new Set(existingTrack.map((kf) => roundClean(kf.Time, 4)));

  if (existingTrack.length === 0) {
    const init = obj.Initial ?? {};
    const kf: ObjectKeyframeData = { Time: 0 };
    if (init.pos && (init.pos.x !== undefined || init.pos.y !== undefined || init.pos.z !== undefined)) {
      kf.Position = {
        x: init.pos.x ?? 0,
        y: init.pos.y ?? 0,
        z: init.pos.z ?? 0,
      };
    }
    if (init.rotation !== undefined) {
      kf.Rotation =
        typeof init.rotation === 'object'
          ? { x: init.rotation.x ?? 0, y: init.rotation.y ?? 0, z: init.rotation.z ?? 0 }
          : init.rotation;
    }
    if (init.scale !== undefined) {
      kf.Scale = init.scale;
    }
    kf.Alpha = init.alpha ?? 1;
    return kf;
  }

  const last = existingTrack[existingTrack.length - 1];
  const lastFraction = timeFactor > 0 ? last.Time / timeFactor : last.Time;
  const nextFraction = Math.min(1, roundClean(lastFraction + 0.01, 4));
  const nextFileTime = roundClean(nextFraction * timeFactor, 4);

  if (existingTimes.has(nextFileTime)) {
    return null;
  }

  const copied: ObjectKeyframeData = JSON.parse(JSON.stringify(last));
  copied.Time = nextFileTime;
  return copied;
}

/** Create a new Object definition using the camera's first keyframe. */
export function createNewObject(event: SequenceEventData | null, existingIds: Set<string>): ObjectDefData {
  const cam = getFirstCameraPosition(event);
  const id = makeUniqueId('object', existingIds);
  return {
    ID: id,
    Initial: {
      pos: { x: cam.x, y: cam.y, z: cam.z + 10000 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: 100,
      alpha: 1,
    },
  };
}

// --- Camera YAML mutators ---

function ensureCameraKeyframesMap(doc: Document, seqIndex: number): YAMLMap | null {
  const seqNode = getSequenceNode(doc, seqIndex);
  if (!seqNode) return null;
  let cam = seqNode.get('Camera', true);
  if (!isMap(cam)) {
    const map = doc.createNode({ Keyframes: {} }) as YAMLMap;
    seqNode.set('Camera', map);
    cam = map;
  }
  let kfs = cam.get('Keyframes', true);
  if (!isMap(kfs)) {
    const map = doc.createNode({}) as YAMLMap;
    cam.set('Keyframes', map);
    kfs = map;
  }
  return isMap(kfs) ? kfs : null;
}

export function setCameraKeyframeFieldInYaml(
  source: string,
  seqIndex: number,
  timeKey: string,
  field: 'x' | 'y' | 'z' | 'fov',
  value: number,
): string {
  return editYamlDocument(source, (doc) => {
    const kfs = ensureCameraKeyframesMap(doc, seqIndex);
    if (!kfs) return;
    let kfNode = kfs.get(timeKey, true);
    if (!isMap(kfNode)) {
      const map = doc.createNode({}) as YAMLMap;
      kfs.set(timeKey, map);
      kfNode = map;
    }
    kfNode.set(field, value);
  });
}

export function addCameraKeyframeInYaml(
  source: string,
  seqIndex: number,
  timeKey: string,
  kf: CameraKeyframeData,
): string {
  return editYamlDocument(source, (doc) => {
    const kfs = ensureCameraKeyframesMap(doc, seqIndex);
    if (!kfs) return;
    kfs.set(timeKey, doc.createNode(kf));
  });
}

export function deleteCameraKeyframeInYaml(
  source: string,
  seqIndex: number,
  timeKey: string,
): string {
  return editYamlDocument(source, (doc) => {
    const kfs = ensureCameraKeyframesMap(doc, seqIndex);
    if (!kfs) return;
    kfs.delete(timeKey);
  });
}

export function renameCameraKeyframeKeyInYaml(
  source: string,
  seqIndex: number,
  oldKey: string,
  newKey: string,
): string {
  return editYamlDocument(source, (doc) => {
    const kfs = ensureCameraKeyframesMap(doc, seqIndex);
    if (!kfs || oldKey === newKey) return;
    const target = kfs.get(oldKey, true);
    if (!isMap(target)) return;
    kfs.delete(oldKey);
    kfs.set(newKey, target);
  });
}

// --- Model YAML mutators ---

function ensureModelsSeq(doc: Document, seqIndex: number): YAMLSeq | null {
  const seqNode = getSequenceNode(doc, seqIndex);
  if (!seqNode) return null;
  let models = seqNode.get('Models', true);
  if (!isSeq(models)) {
    const newSeq = doc.createNode([]) as YAMLSeq;
    seqNode.set('Models', newSeq);
    models = newSeq;
  }
  return isSeq(models) ? models : null;
}

function getModelNode(doc: Document, seqIndex: number, modelIndex: number): YAMLMap | null {
  const models = getSequenceNode(doc, seqIndex)?.get('Models', true);
  if (!isSeq(models)) return null;
  const node = models.get(modelIndex, true);
  return isMap(node) ? node : null;
}

export function createNewModel(event: SequenceEventData | null, existingIds: Set<string>): ModelDefData {
  const cam = getFirstCameraPosition(event);
  const existingScale = event?.Models?.find((m) => typeof m.Initial?.scale === 'number')?.Initial?.scale;
  const id = makeUniqueId('model', existingIds);
  return {
    ID: id,
    Initial: {
      position: { x: cam.x, y: cam.y, z: cam.z + 10000 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: existingScale ?? 1,
      alpha: 1,
      animations: [],
    },
  };
}

export function addModelInYaml(source: string, seqIndex: number, newModel: ModelDefData): string {
  return editYamlDocument(source, (doc) => {
    const models = ensureModelsSeq(doc, seqIndex);
    if (!models) return;
    models.add(doc.createNode(newModel));
  });
}

export function duplicateModelInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  newId: string,
): string {
  return editYamlDocument(source, (doc) => {
    const models = ensureModelsSeq(doc, seqIndex);
    if (!models) return;
    const target = models.get(modelIndex, true);
    if (!isMap(target)) return;
    const cloned = target.clone() as YAMLMap;
    cloned.set('ID', newId);
    models.items.splice(modelIndex + 1, 0, cloned);
  });
}

export function deleteModelInYaml(source: string, seqIndex: number, modelIndex: number): string {
  return editYamlDocument(source, (doc) => {
    const models = getSequenceNode(doc, seqIndex)?.get('Models', true);
    if (!isSeq(models)) return;
    models.delete(modelIndex);
  });
}

export function setModelIdInYaml(source: string, seqIndex: number, modelIndex: number, id: string): string {
  return editYamlDocument(source, (doc) => {
    const model = getModelNode(doc, seqIndex, modelIndex);
    if (!model) return;
    model.set('ID', id);
  });
}

export function setModelInitialPathInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  path: (string | number)[],
  value: unknown,
): string {
  return editYamlDocument(source, (doc) => {
    const model = getModelNode(doc, seqIndex, modelIndex);
    if (!model) return;
    let initial = model.get('Initial', true);
    if (!isMap(initial)) {
      const map = doc.createNode({}) as YAMLMap;
      model.set('Initial', map);
      initial = map;
    }
    if (value === undefined) {
      doc.deleteIn(['Sequence', seqIndex, 'Models', modelIndex, 'Initial', ...path]);
    } else {
      doc.setIn(['Sequence', seqIndex, 'Models', modelIndex, 'Initial', ...path], value);
    }
  });
}

function getModelTrackNode(
  doc: Document,
  seqIndex: number,
  modelIndex: number,
  trackIndex: number | null,
): YAMLSeq | null {
  const model = getModelNode(doc, seqIndex, modelIndex);
  if (!model) return null;
  let kfs = model.get('Keyframes', true);
  if (!isSeq(kfs)) {
    const newSeq = doc.createNode([]) as YAMLSeq;
    model.set('Keyframes', newSeq);
    kfs = newSeq;
  }
  if (!isSeq(kfs)) return null;
  if (trackIndex === null) return kfs;
  const track = kfs.get(trackIndex, true);
  return isSeq(track) ? track : null;
}

export function addModelKeyframeInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  trackIndex: number | null,
  newKf: ObjectKeyframeData,
): string {
  return editYamlDocument(source, (doc) => {
    const track = getModelTrackNode(doc, seqIndex, modelIndex, trackIndex);
    if (!track) return;
    track.add(doc.createNode(newKf));
  });
}

export function deleteModelKeyframeInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  trackIndex: number | null,
  kfIndex: number,
): string {
  return editYamlDocument(source, (doc) => {
    const track = getModelTrackNode(doc, seqIndex, modelIndex, trackIndex);
    if (!track) return;
    track.delete(kfIndex);
  });
}

export function setModelKeyframeFieldInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  trackIndex: number | null,
  kfIndex: number,
  path: (string | number)[],
  value: unknown,
): string {
  const basePath =
    trackIndex === null
      ? ['Sequence', seqIndex, 'Models', modelIndex, 'Keyframes', kfIndex]
      : ['Sequence', seqIndex, 'Models', modelIndex, 'Keyframes', trackIndex, kfIndex];
  return editYamlDocument(source, (doc) => {
    if (value === undefined) {
      doc.deleteIn([...basePath, ...path]);
    } else {
      doc.setIn([...basePath, ...path], value);
    }
  });
}

export function buildNextModelKeyframe(
  model: ModelDefData,
  existingTrack: ObjectKeyframeData[],
  timeFactor: number,
): ObjectKeyframeData | null {
  const existingTimes = new Set(existingTrack.map((kf) => roundClean(kf.Time, 4)));

  if (existingTrack.length === 0) {
    const init = model.Initial ?? {};
    const kf: ObjectKeyframeData = { Time: 0 };
    if (init.position && (init.position.x !== undefined || init.position.y !== undefined || init.position.z !== undefined)) {
      kf.Position = {
        x: init.position.x ?? 0,
        y: init.position.y ?? 0,
        z: init.position.z ?? 0,
      };
    }
    if (init.rotation !== undefined) {
      kf.Rotation =
        typeof init.rotation === 'object'
          ? { x: init.rotation.x ?? 0, y: init.rotation.y ?? 0, z: init.rotation.z ?? 0 }
          : init.rotation;
    }
    if (init.scale !== undefined) {
      kf.Scale = init.scale;
    }
    kf.Alpha = init.alpha ?? 1;
    return kf;
  }

  const last = existingTrack[existingTrack.length - 1];
  const lastFraction = timeFactor > 0 ? last.Time / timeFactor : last.Time;
  const nextFraction = Math.min(1, roundClean(lastFraction + 0.01, 4));
  const nextFileTime = roundClean(nextFraction * timeFactor, 4);

  if (existingTimes.has(nextFileTime)) {
    return null;
  }

  const copied: ObjectKeyframeData = JSON.parse(JSON.stringify(last));
  copied.Time = nextFileTime;
  return copied;
}

export function addModelAnimationInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  anim: ModelAnimationData,
): string {
  return editYamlDocument(source, (doc) => {
    const model = getModelNode(doc, seqIndex, modelIndex);
    if (!model) return;
    let initial = model.get('Initial', true);
    if (!isMap(initial)) {
      const map = doc.createNode({}) as YAMLMap;
      model.set('Initial', map);
      initial = map;
    }
    let anims = initial.get('animations', true);
    if (!isSeq(anims)) {
      const seq = doc.createNode([]) as YAMLSeq;
      initial.set('animations', seq);
      anims = seq;
    }
    anims.add(doc.createNode(anim));
  });
}

export function deleteModelAnimationInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  animIndex: number,
): string {
  return editYamlDocument(source, (doc) => {
    const anims = doc.getIn(['Sequence', seqIndex, 'Models', modelIndex, 'Initial', 'animations'], true);
    if (!isSeq(anims)) return;
    anims.delete(animIndex);
  });
}

export function setModelAnimationFieldInYaml(
  source: string,
  seqIndex: number,
  modelIndex: number,
  animIndex: number,
  field: keyof ModelAnimationData,
  value: unknown,
): string {
  return editYamlDocument(source, (doc) => {
    const path = ['Sequence', seqIndex, 'Models', modelIndex, 'Initial', 'animations', animIndex, field];
    if (value === undefined) {
      doc.deleteIn(path);
    } else {
      doc.setIn(path, value);
    }
  });
}
