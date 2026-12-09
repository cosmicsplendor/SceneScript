type EasingFns = {
    [Key: string]: (x: number, f?: number) => number
}
let seed = 0
export const randomSeed = (newSeed: number) => {
    seed = newSeed
}
export const seededRand = (to: number = 1, from = 0) => {
    seed = (seed * 9301 + 49297) % 233280
    const rnd = seed / 233280
    return from + Math.floor((to - from + 1) * rnd)
}
export const rand = (to: number, from = 0) => from + Math.floor((to - from + 1) * Math.random())

export const randf = (to: number, from = 0) => from + (to - from) * Math.random()

export const skewedRand = (to: number, from = 0) => from + Math.floor((to - from + 1) * Math.random() * Math.random())

export const pickOne = <EntryType>(array: Array<EntryType>) => array[rand(array.length - 1)]

export const clamp = (from = 0, to = 1, numToClamp: number) => Math.min(to, Math.max(from, numToClamp))

export const sign = (num: number) => num === 0 ? 1 : num / Math.abs(num)

export const lerp = (from: number, to: number, num: number) => (num - from) / (to - from)

export const stripFloat = (num: number, place: number) => Math.floor(num * place) / place

export const roundFloat = (num: number, place: number) => Math.round(num * place) / place

export const len = (x: number, y: number) => Math.sqrt(x * x + y * y)

export const sqLen = (x: number, y: number) => x * x + y * y

export const calcNormal = (x: number, y: number) => { // computes perpendicular components
    const length = len(x, y)
    return { x: y / length, y: -x / length }
}

export const normalize = (x: number, y: number) => { // returns unit vector
    const magnitude = len(x, y)
    return { x: x / magnitude, y: y / magnitude }
}

const sampleBezier = (t: number, p1: number, p2: number) =>
    ((1 - 3 * p2 + 3 * p1) * t + (3 * p2 - 6 * p1)) * t * t + 3 * p1 * t;

const sampleBezierSlope = (t: number, p1: number, p2: number) =>
    (3 * (1 - 3 * p2 + 3 * p1) * t + 2 * (3 * p2 - 6 * p1)) * t + 3 * p1;

/** Builds a single-argument CSS-style cubic-bezier easing function from control points. */
const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
        const err = sampleBezier(t, x1, x2) - x;
        if (Math.abs(err) < 1e-6) return sampleBezier(t, y1, y2);
        const slope = sampleBezierSlope(t, x1, x2);
        if (Math.abs(slope) < 1e-6) break;
        t -= err / slope;
    }
    let lo = 0;
    let hi = 1;
    t = clamp(0, 1, t);
    for (let i = 0; i < 12; i++) {
        const val = sampleBezier(t, x1, x2);
        if (Math.abs(val - x) < 1e-6) break;
        if (val < x) lo = t;
        else hi = t;
        t = (lo + hi) * 0.5;
    }
    return sampleBezier(t, y1, y2);
};

/** Combines an ease-out entry on [0, 0.5] with an ease-in exit on [0.5, 1] for mid-motion hover. */
const makeOutIn = (
    outFn: (x: number) => number,
    inFn: (x: number) => number
) => (x: number): number => (x < 0.5 ? outFn(2 * x) * 0.5 : 0.5 + inFn(2 * x - 1) * 0.5);

const makeBackIn = (c: number) => (x: number): number => (c + 1) * x * x * x - c * x * x;

const makeBackOut = (c: number) => (x: number): number =>
    1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);

const makeBackInOut = (c: number) => (x: number): number => {
    const s = c * 1.525;
    return x < 0.5
        ? (Math.pow(2 * x, 2) * ((s + 1) * 2 * x - s)) / 2
        : (Math.pow(2 * x - 2, 2) * ((s + 1) * (x * 2 - 2) + s) + 2) / 2;
};

const makeSteps = (steps: number) => (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return Math.floor(x * steps) / steps;
};

const makeStaircase = (steps: number) => (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return (Math.floor(x * steps) + easingFns.cubicInOut((x * steps) % 1)) / steps;
};

/** Damped cosine spring normalized so f(0) = 0 and f(1) = 1. */
const makeNormalizedSpring = (damping: number, frequency: number) => {
    const raw = (x: number) => 1 - Math.exp(-damping * x) * Math.cos(frequency * x);
    const endValue = raw(1);
    return (x: number): number => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        return raw(x) / endValue;
    };
};

export const easingFns: EasingFns = {
    linear(x) {
        return x
    },
    ease: cubicBezier(0.25, 0.1, 0.25, 1),
    easeIn: cubicBezier(0.42, 0, 1, 1),
    easeOut: cubicBezier(0, 0, 0.58, 1),
    easeInOut: cubicBezier(0.42, 0, 0.58, 1),
    snappy: cubicBezier(0.2, 0, 0, 1),
    anticipate: cubicBezier(0.36, 0, 0.66, -0.56),
    overshoot: cubicBezier(0.34, 1.56, 0.64, 1),
    whipInOut: cubicBezier(0.85, 0, 0.15, 1),
    quadIn(x) {
        return x * x
    },
    quadOut(x) {
        return 1 - (1 - x) * (1 - x)
    },
    quadInOut(x) {
        return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2
    },
    cubicIn(x) {
        return x * x * x
    },
    cubicOut(x) {
        return 1 - (1 - x) * (1 - x) * (1 - x)
    },
    cubicInOut(x) {
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
    },
    quartIn(x) {
        return x * x * x * x
    },
    quartOut(x) {
        return 1 - Math.pow(1 - x, 4)
    },
    quartInOut(x) {
        return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2
    },
    quintIn(x) {
        return x * x * x * x * x
    },
    quintOut(x) {
        return 1 - Math.pow(1 - x, 5)
    },
    quintInOut(x) {
        return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2
    },
    sineIn(x) {
        return 1 - Math.cos((x * Math.PI) / 2)
    },
    sineOut(x) {
        return Math.sin((x * Math.PI) / 2)
    },
    sineInOut(x) {
        return -(Math.cos(Math.PI * x) - 1) / 2
    },
    expoIn(x) {
        return x === 0 ? 0 : Math.pow(2, 10 * (x - 1))
    },
    expoOut(x) {
        return x === 1 ? 1 : 1 - Math.pow(2, -10 * x)
    },
    expoInOut(x) {
        if (x === 0) return 0
        if (x === 1) return 1
        if (x < 0.5) return Math.pow(2, 20 * x - 10) / 2
        return (2 - Math.pow(2, -20 * x + 10)) / 2
    },
    circIn(x) {
        return 1 - Math.sqrt(1 - x * x)
    },
    circOut(x) {
        return Math.sqrt(1 - Math.pow(x - 1, 2))
    },
    circInOut(x) {
        return x < 0.5
            ? (1 - Math.sqrt(1 - Math.pow(2 * x, 2))) / 2
            : (Math.sqrt(1 - Math.pow(-2 * x + 2, 2)) + 1) / 2
    },
    quadOutIn: makeOutIn(x => easingFns.quadOut(x), x => easingFns.quadIn(x)),
    cubicOutIn: makeOutIn(x => easingFns.cubicOut(x), x => easingFns.cubicIn(x)),
    quartOutIn: makeOutIn(x => easingFns.quartOut(x), x => easingFns.quartIn(x)),
    sineOutIn: makeOutIn(x => easingFns.sineOut(x), x => easingFns.sineIn(x)),
    expoOutIn: makeOutIn(x => easingFns.expoOut(x), x => easingFns.expoIn(x)),
    circOutIn: makeOutIn(x => easingFns.circOut(x), x => easingFns.circIn(x)),
    backIn: makeBackIn(1.70158),
    backOut: makeBackOut(1.70158),
    backInOut: makeBackInOut(1.70158),
    backInStrong: makeBackIn(2.6),
    backOutStrong: makeBackOut(2.6),
    backInOutStrong: makeBackInOut(2.6),
    elasticIn(x) {
        const c = (2 * Math.PI) / 3
        return x === 0 ? 0 : x === 1 ? 1 : -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * c)
    },
    elasticOut(x) {
        const c = (2 * Math.PI) / 3
        return x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c) + 1
    },
    elasticInOut(x) {
        const c = (2 * Math.PI) / 4.5
        return x === 0 ? 0 : x === 1 ? 1 : x < 0.5
            ? -(Math.pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * c)) / 2
            : (Math.pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * c)) / 2 + 1
    },
    bounceIn(x) {
        return 1 - easingFns.bounceOut(1 - x)
    },
    bounceOut(x) {
        const n = 7.5625
        const d = 2.75

        if (x < 1 / d) {
            return n * x * x
        } else if (x < 2 / d) {
            return n * (x -= 1.5 / d) * x + 0.88  // Was 0.75 - less dip
        } else if (x < 2.5 / d) {
            return n * (x -= 2.25 / d) * x + 0.97  // Was 0.9375 - less dip
        } else {
            return n * (x -= 2.625 / d) * x + 0.995  // Was 0.984375 - less dip
        }
    },
    bounceInOut(x) {
        return x < 0.5
            ? (1 - easingFns.bounceOut(1 - 2 * x)) / 2
            : (1 + easingFns.bounceOut(2 * x - 1)) / 2
    },
    smoothStep(x) {
        return x * x * (3 - 2 * x)
    },
    smootherStep(x) {
        return x * x * x * (x * (x * 6 - 15) + 10)
    },
    step(x) {
        return x < 1 ? 0 : 1
    },
    stepStart(x) {
        return x <= 0 ? 0 : 1
    },
    stepMid(x) {
        return x < 0.5 ? 0 : 1
    },
    steps2: makeSteps(2),
    steps3: makeSteps(3),
    steps4: makeSteps(4),
    steps6: makeSteps(6),
    steps8: makeSteps(8),
    steps12: makeSteps(12),
    steps24: makeSteps(24),
    lateCommit(x) {
        return x * x / (x * x + (1 - x))
    },
    earlyCommit(x) {
        const y = 1 - x
        return 1 - (y * y / (y * y + (1 - y)))
    },
    quantStep(x) {
        return x === 1 ? 1 : Math.floor(x * 3) / 3
    },
    powerStep(x) {
        const a = x * x
        const b = (1 - x) * (1 - x)
        return a / (a + b)
    },
    powerStepSharp(x) {
        const a = x * x * x * x
        const b = (1 - x) * (1 - x) * (1 - x) * (1 - x)
        return a / (a + b)
    },
    powerStep4(x) {
        const a = x * x; const b = (1 - x) * (1 - x)
        return (a * a) / (a * a + b * b)
    },
    segmentedLinear(x, steps = 3) {
        const s = 1 / steps
        const i = Math.floor(x / s)
        const t = (x - i * s) / s
        return (i + t) * s
    },
    criticallyDamped(x: number) {
        return 1 - Math.exp(-6 * x) - 6 * x * Math.exp(-6 * x);
    },
    spring(x: number) {
        return 1 + (-Math.exp(-6.9 * x) * Math.cos(-20 * x));
    },
    springSoft: makeNormalizedSpring(5.5, 12),
    springSnappy: makeNormalizedSpring(8.5, 22),
    slingshot(x: number) {
        return x < 0.5
            ? 4 * x * x * x - 0.5 * x  // Anticipation
            : 1 - Math.pow(-2 * x + 2, 3) / 2; // Soft landing
    },
    staircase: makeStaircase(100),
    staircase3: makeStaircase(3),
    staircase4: makeStaircase(4),
    staircase5: makeStaircase(5),
    staircase8: makeStaircase(8),
    staircase12: makeStaircase(12),
    holdSineOut(x, finishAt = 0.5) {
        if (x <= 0) return 0;
        if (finishAt <= 0 || x >= finishAt) return 1;
        return Math.sin(((x / finishAt) * Math.PI) / 2);
    },
    earlyOut(x, finishAt = 0.5) {
        if (x <= 0) return 0;
        if (finishAt <= 0 || x >= finishAt) return 1;
        return easingFns.cubicOut(x / finishAt);
    },
    lateIn(x, startAt = 0.5) {
        if (x <= startAt) return 0;
        if (startAt >= 1 || x >= 1) return 1;
        return easingFns.cubicIn((x - startAt) / (1 - startAt));
    },
    pingPong(x) {
        if (x <= 0 || x >= 1) return 0;
        return x < 0.5 ? 2 * x : 2 * (1 - x);
    },
    pingPongSmooth(x) {
        if (x <= 0 || x >= 1) return 0;
        return (1 - Math.cos(2 * Math.PI * x)) / 2;
    },
    bellCurve(x) {
        if (x <= 0 || x >= 1) return 0;
        return Math.sin(Math.PI * x);
    }
}
/**
 * Distributes event start times uniformly in a given interval.
 * @param overallDuration Total interval duration
 * @param eventDuration Duration of each event
 * @param numEvents Number of events
 * @param mode "space-between" (default) or "space-around"
 * @returns Array of start times (ascending)
 */
export function distributeEventStartTimes(
    overallDuration: number,
    eventDuration: number,
    numEvents: number,
    mode: "space-between" | "space-around" | "ease-quad" | "ease-cubic" | "ease-sine" = "space-between"
): number[] {
    if (numEvents <= 0) return [];
    if (numEvents === 1) {
        if (mode === "space-around") {
            return [Math.max(0, (overallDuration - eventDuration) / 2)];
        }
        return [0];
    }
    if (overallDuration <= eventDuration) {
        return Array(numEvents).fill(0);
    }

    // Handle linear distribution modes
    if (mode === "space-between") {
        // First at 0, last at overallDuration - eventDuration
        const interval = (overallDuration - eventDuration) / (numEvents - 1);
        return Array.from({ length: numEvents }, (_, i) =>
            +(i * interval).toFixed(8)
        );
    } else if (mode === "space-around") {
        // space-around: equal gap at both ends and between events
        const totalEventsDuration = eventDuration * numEvents;
        const totalGap = overallDuration - totalEventsDuration;
        const gap = totalGap / (numEvents + 1);
        return Array.from({ length: numEvents }, (_, i) =>
            +(gap * (i + 1) + eventDuration * i).toFixed(8)
        );
    }

    // Handle easing distribution modes
    const maxStart = overallDuration - eventDuration;

    // Generate normalized positions (0 to 1) for each event
    const normalizedPositions = Array.from({ length: numEvents }, (_, i) => {
        if (numEvents === 1) return 0;
        return i / (numEvents - 1);
    });

    // Apply easing function based on mode (all use ease-in-out)
    const easedPositions = normalizedPositions.map(t => {
        switch (mode) {
            case "ease-quad":
                // Quadratic ease-in-out
                return t < 0.5
                    ? 2 * t * t
                    : 1 - Math.pow(-2 * t + 2, 2) / 2;

            case "ease-cubic":
                // Cubic ease-in-out
                return t < 0.5
                    ? 4 * t * t * t
                    : 1 - Math.pow(-2 * t + 2, 3) / 2;

            case "ease-sine":
                // Sine ease-in-out
                return -(Math.cos(Math.PI * t) - 1) / 2;

            default:
                return t; // Linear fallback
        }
    });

    // Convert eased positions to actual start times
    return easedPositions.map(pos => +(pos * maxStart).toFixed(8));
}

export function getGlobalBBox(element: SVGGraphicsElement | HTMLElement): DOMRect {
    // This branch handles non-SVG elements like <div>s.
    if (!('getBBox' in element) || !element.ownerSVGElement) {
        const elementRect = element.getBoundingClientRect();

        const container = document.querySelector('#CONTAINERX') as HTMLElement;

        if (!container) {
            console.error(
                "CRITICAL ERROR: Could not find container with ID '#CONTAINERX'. Returning viewport-relative coordinates."
            );
            return elementRect;
        }

        const containerRect = container.getBoundingClientRect();

        // --- THIS IS THE CRITICAL FIX FOR SCALING ---

        // 1. Calculate the current scale factor of the Remotion player.
        // `offsetWidth` is the element's true layout width (e.g., 1920).
        // `getBoundingClientRect().width` is its visual, scaled-down width on screen.
        const scale = container.offsetWidth
            ? containerRect.width / container.offsetWidth
            : 1;

        // If scale is 0 or invalid, we can't proceed.
        if (!scale || !isFinite(scale)) {
            return new DOMRect(0, 0, 0, 0);
        }

        // 2. Calculate the element's position relative to the container's top-left.
        const relativeLeft = elementRect.left - containerRect.left;
        const relativeTop = elementRect.top - containerRect.top;

        // 3. Un-scale the relative position AND the element's size to get the
        //    true coordinates and dimensions within the composition's native resolution.
        return new DOMRect(
            relativeLeft / scale,
            relativeTop / scale,
            elementRect.width / scale,
            elementRect.height / scale
        );
        // ---------------------------------------------
    }

    // The SVG logic below is already correct because getBBox() and getCTM()
    // operate in the SVG's un-scaled coordinate space. It does not need changes.
    const bbox = element.getBBox();
    const ctm = element.getCTM();

    if (!ctm) {
        return new DOMRect(bbox.x, bbox.y, bbox.width, bbox.height);
    }

    const svg = element.ownerSVGElement;
    if (!svg) {
        console.warn('Element is not part of an SVG document.');
        return new DOMRect(bbox.x, bbox.y, bbox.width, bbox.height);
    }

    let p1 = svg.createSVGPoint();
    p1.x = bbox.x;
    p1.y = bbox.y;

    let p2 = svg.createSVGPoint();
    p2.x = bbox.x + bbox.width;
    p2.y = bbox.y;

    let p3 = svg.createSVGPoint();
    p3.x = bbox.x;
    p3.y = bbox.y + bbox.height;

    let p4 = svg.createSVGPoint();
    p4.x = bbox.x + bbox.width;
    p4.y = bbox.y + bbox.height;

    p1 = p1.matrixTransform(ctm);
    p2 = p2.matrixTransform(ctm);
    p3 = p3.matrixTransform(ctm);
    p4 = p4.matrixTransform(ctm);

    const minX = Math.min(p1.x, p2.x, p3.x, p4.x);
    const maxX = Math.max(p1.x, p2.x, p3.x, p4.x);
    const minY = Math.min(p1.y, p2.y, p3.y, p4.y);
    const maxY = Math.max(p1.y, p2.y, p3.y, p4.y);

    return new DOMRect(minX, minY, maxX - minX, maxY - minY);
}