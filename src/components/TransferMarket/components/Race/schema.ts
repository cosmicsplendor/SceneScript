import { z } from 'zod';

/**
 * Zod schema for the RaceScene animation document (the YAML edited in /editor).
 *
 * Covers:
 *  - required fields (Sequence, EventID, Duration, object/model IDs, model Initial.name)
 *  - known asset names (sprite frames from the texture atlas, model files, clips, modifiers, event ids)
 *  - number ranges (FOV, ORIGIN_Y, alpha, FogFactor, shake decay, ...)
 *
 * `frameNames` is the set of sprite frames listed in the texture atlas metadata.
 * Pass `null` when the atlas is unavailable to skip frame-name checks (so a failed
 * fetch never blocks every document).
 */
export type FrameRegistry = Set<string> | null;

const supportedModelFile = /\.(glb|fbx)$/i;

export function createRaceSchema(frameNames: FrameRegistry) {
  const finite = z.number().finite();
  const positive = z.number().positive().finite();
  const unit = z.number().min(0).max(1);

  const frameName = z
    .string()
    .min(1)
    .superRefine((value, ctx) => {
      if (frameNames !== null && !frameNames.has(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown sprite frame "${value}" (not present in the texture atlas).`,
        });
      }
    });

  const position = z.object({
    x: finite.optional(),
    y: finite.optional(),
    z: finite.optional(),
  });

  const rect = z.object({ x: finite, y: finite, width: finite, height: finite });

  const colorCorrection = z.object({
    exposure: z.number().min(0).finite().optional(),
    contrast: z.number().min(0).finite().optional(),
    saturation: z.number().min(0).finite().optional(),
    tint: z.string().optional(),
  });

  // `Modifier`/`Modifiers` accept a string, a list of names, or a { name: params } map.
  const modifierRef = z.union([z.string(), z.array(z.string()), z.record(z.any())]);

  const objectInitial = z.object({
    frame: frameName.optional(),
    pos: position.optional(),
    billboard: z.boolean().optional(),
    scale: finite.optional(),
    scaleX: finite.optional(),
    scaleY: finite.optional(),
    alpha: unit.optional(),
    brightness: z.number().min(0).finite().optional(),
    overlay: z.string().optional(),
    flip: z.boolean().optional(),
    rotation: z.union([finite, position]).optional(),
    anchor: position.optional(),
    Clip: z.string().optional(),
    Modifier: modifierRef.optional(),
    Modifiers: modifierRef.optional(),
    BlendMode: z.enum(['Screen', 'Normal']).optional(),
    mask: z
      .object({
        frame: frameName,
        dest: rect.optional(),
      })
      .optional(),
  });

  const keyframe = z.object({
    Time: finite,
    Clip: z.string().optional(),
    Frame: frameName.optional(),
    Position: position.optional(),
    Scale: finite.optional(),
    ScaleX: finite.optional(),
    ScaleY: finite.optional(),
    Alpha: unit.optional(),
    Brightness: z.number().min(0).finite().optional(),
    Rotation: z.union([finite, position]).optional(),
    Flip: z.boolean().optional(),
    Easing: z.record(z.string()).optional(),
    Modifiers: z.record(z.any()).optional(),
    MaskDest: rect.optional(),
  });

  // Keyframes are either a flat list or a list of parallel tracks.
  const keyframeTrack = z.union([z.array(keyframe), z.array(z.array(keyframe))]);

  const objectDefinition = z.object({
    ID: z.string().min(1),
    Initial: objectInitial.optional(),
    Keyframes: keyframeTrack.optional(),
    CrossFade: z
      .array(
        z.object({
          Time: finite,
          Duration: finite,
          TargetFrame: frameName,
          Offset: position.optional(),
          Curve: z.enum(['Linear', 'EaseInOut']).optional(),
        }),
      )
      .optional(),
    Highlight: z
      .array(
        z.object({
          Time: finite,
          Duration: finite,
          Frame: frameName,
          Color: z.string().optional(),
          BlendMode: z.string().optional(),
        }),
      )
      .optional(),
  });

  const modelProp = z.object({
    model: z.string().optional(),
    name: z.string().optional(),
    attachTo: z.string().min(1),
    scale: z.union([finite, z.tuple([finite, finite, finite]), position]).optional(),
    offset: z.union([z.tuple([finite, finite, finite]), position]).optional(),
    rotation: z.union([z.tuple([finite, finite, finite]), position]).optional(),
    rotationUnit: z.enum(['deg', 'rad']).optional(),
    alpha: z.number().min(0).finite().optional(),
    colorCorrection: colorCorrection.optional(),
  });

  const modelInitial = z.object({
    name: z.string().min(1),
    position: position.optional(),
    rotation: z.union([finite, position]).optional(),
    scale: finite.optional(),
    alpha: unit.optional(),
    flip: z.boolean().optional(),
    colorCorrection: colorCorrection.optional(),
    Modifier: modifierRef.optional(),
    Modifiers: modifierRef.optional(),
    animations: z
      .array(
        z.object({
          index: z.number().int().nonnegative(),
          offset: z.number().min(0).lt(1).optional(),
          duration: positive.optional(),
          speed: positive.optional(),
          loop: z.union([z.number().nonnegative(), z.boolean()]).optional(),
          transition: z.literal(0).optional(),
        }),
      )
      .optional(),
    animationIndex: z.number().int().nonnegative().optional(),
    duration: positive.optional(),
    animationOffset: z.number().min(0).lt(1).optional(),
    animationDuration: unit.optional(),
    animationSpeed: positive.optional(),
    animationDelay: z.number().min(0).finite().optional(),
    loop: z.union([z.number().nonnegative(), z.boolean()]).optional(),
    props: z.array(modelProp).optional(),
  });

  const modelDefinition = z.object({
    ID: z.string().min(1),
    Initial: modelInitial.optional(),
    Keyframes: keyframeTrack.optional(),
    props: z.array(modelProp).optional(),
  });

  const clipDefinition = z.object({
    FrameDuration: positive,
    Prefix: z.string().min(1),
    Frames: z.array(z.number().int().nonnegative()),
    Playback: z.enum(['Loop', 'Once']),
  });

  const modifierDefinition = z.object({
    Type: z.enum(['Oscillator', 'Sequence']),
    TargetProperty: z.enum([
      'position.x',
      'position.y',
      'position.z',
      'scale',
      'rotation',
      'alpha',
      'scaleX',
      'scaleY',
    ]),
    Waveform: z.enum(['Sine', 'Noise', 'Cosine']).optional(),
    Frequency: positive.optional(),
    Playback: z.enum(['Loop']).optional(),
    Interpolation: z.string().optional(),
    Values: z.array(finite).optional(),
    CycleDuration: positive.optional(),
    Amplitude: finite.optional(),
  });

  const cameraKeyframe = z.object({
    x: finite.optional(),
    y: finite.optional(),
    z: finite.optional(),
    fov: z.number().gt(0).lte(180).optional(),
    Easing: z.record(z.string()).optional(),
    ShakeForce: z.number().min(0).finite().optional(),
    ShakeDecay: unit.optional(),
    ShakeRatioX: finite.optional(),
    ShakeRatioY: finite.optional(),
    ShakeRatioZ: finite.optional(),
  });

  const cameraDefinition = z.object({
    Initial: position.optional(),
    Keyframes: z.record(cameraKeyframe),
  });

  const sequenceEvent = z.object({
    EventID: z.string().min(1),
    Duration: positive,
    Camera: cameraDefinition.optional(),
    Objects: z.array(objectDefinition).optional(),
    Models: z.array(modelDefinition).optional(),
    Generators: z.array(z.any()).optional(),
    ORIGIN_Y: unit.optional(),
  });

  const base = z.object({
    Clips: z.record(clipDefinition).optional(),
    Models: z.record(
      z.string().regex(supportedModelFile, 'Model assets must reference a .glb or .fbx file.'),
    ).optional(),
    Modifiers: z.record(modifierDefinition).optional(),
    Sequence: z.array(sequenceEvent).min(1, 'At least one sequence event is required.'),
    StartSequence: z.string().optional(),
    EndSequence: z.string().optional(),
    HidePrevious: z.boolean().optional(),
    FOV: z.number().gt(0).lte(180).optional(),
    FogFactor: z.number().min(0).finite().optional(),
    FogColor: z.union([z.string(), z.number()]).optional(),
    ORIGIN_Y: unit.optional(),
    Billboard: z.boolean().optional(),
    cameraOrientation: position.optional(),
    XOffset: finite.optional(),
    ZOffset: finite.optional(),
    background: z.string().optional(),
    Terrain: z.any().optional(),
  });

  return base.superRefine((data, ctx) => {
    const models = data.Models ?? {};
    const clips = data.Clips ?? {};
    const modifiers = data.Modifiers ?? {};

    const eventIds = new Set(data.Sequence.map((event) => event.EventID));
    if (data.StartSequence !== undefined && !eventIds.has(data.StartSequence)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['StartSequence'],
        message: `Unknown event "${data.StartSequence}".`,
      });
    }
    if (data.EndSequence !== undefined && !eventIds.has(data.EndSequence)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EndSequence'],
        message: `Unknown event "${data.EndSequence}".`,
      });
    }

    const checkModifierRef = (value: unknown, path: (string | number)[]) => {
      const report = (name: unknown, namePath: (string | number)[]) => {
        if (typeof name === 'string' && !(name in modifiers)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: namePath,
            message: `Unknown modifier "${name}".`,
          });
        }
      };
      if (typeof value === 'string') {
        report(value, path);
      } else if (Array.isArray(value)) {
        value.forEach((name, index) => report(name, [...path, index]));
      } else if (value && typeof value === 'object') {
        Object.keys(value).forEach((name) => report(name, path));
      }
    };

    const forEachKeyframe = (
      track: unknown,
      basePath: (string | number)[],
      visit: (keyframe: any, path: (string | number)[]) => void,
    ) => {
      if (!Array.isArray(track)) return;
      track.forEach((entry, outer) => {
        if (Array.isArray(entry)) {
          entry.forEach((keyframe, inner) => visit(keyframe, [...basePath, outer, inner]));
        } else {
          visit(entry, [...basePath, outer]);
        }
      });
    };

    data.Sequence.forEach((event, eventIndex) => {
      (event.Objects ?? []).forEach((object, objectIndex) => {
        const objectPath = ['Sequence', eventIndex, 'Objects', objectIndex];
        const initial = object.Initial;
        if (initial) {
          if (initial.Clip !== undefined && !(initial.Clip in clips)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...objectPath, 'Initial', 'Clip'],
              message: `Unknown clip "${initial.Clip}".`,
            });
          }
          const mods = initial.Modifier ?? initial.Modifiers;
          if (mods !== undefined) {
            checkModifierRef(mods, [...objectPath, 'Initial', 'Modifier']);
          }
        }
        forEachKeyframe(object.Keyframes, [...objectPath, 'Keyframes'], (keyframe, keyframePath) => {
          if (keyframe?.Clip !== undefined && !(keyframe.Clip in clips)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...keyframePath, 'Clip'],
              message: `Unknown clip "${keyframe.Clip}".`,
            });
          }
          if (keyframe?.Modifiers !== undefined) {
            checkModifierRef(keyframe.Modifiers, [...keyframePath, 'Modifiers']);
          }
        });
      });

      (event.Models ?? []).forEach((model, modelIndex) => {
        const modelPath = ['Sequence', eventIndex, 'Models', modelIndex];
        const mods = model.Initial?.Modifier ?? model.Initial?.Modifiers;
        if (mods !== undefined) {
          checkModifierRef(mods, [...modelPath, 'Initial', 'Modifier']);
        }
        (model.Initial?.props ?? model.props ?? []).forEach((prop, propIndex) => {
          const propModel = prop?.model ?? prop?.name;
          if (propModel !== undefined && !(propModel in models)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...modelPath, 'props', propIndex],
              message: `Unknown model "${propModel}".`,
            });
          }
        });
      });
    });

    // A model instance must resolve its asset from the first definition that declares it.
    const firstModelName = new Map<string, string | undefined>();
    data.Sequence.forEach((event) => {
      (event.Models ?? []).forEach((model) => {
        if (!firstModelName.has(model.ID)) {
          firstModelName.set(model.ID, model.Initial?.name);
        }
      });
    });
    for (const [id, name] of firstModelName) {
      if (!name) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['Sequence'],
          message: `Model instance "${id}" must define Initial.name.`,
        });
      } else if (!(name in models)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['Sequence'],
          message: `Model instance "${id}" references unknown model "${name}".`,
        });
      }
    }
  });
}

/** Flattens Zod issues into readable "path — message" lines. */
export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 15)
    .map((issue) => {
      const path = issue.path.reduce<string>((accumulator, segment) => {
        if (typeof segment === 'number') return `${accumulator}[${segment}]`;
        return accumulator ? `${accumulator}.${segment}` : String(segment);
      }, '');
      return path ? `${path} — ${issue.message}` : issue.message;
    })
    .join('\n');
}
