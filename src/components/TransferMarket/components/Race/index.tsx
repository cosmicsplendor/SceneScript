import {
	continueRender,
	delayRender,
	staticFile,
	useCurrentFrame,
	useVideoConfig,
} from 'remotion';
import React, { useEffect, useRef, useState, useLayoutEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils';
import { buildTerrain, resetTerrainHeightAt } from "./buildTerrain"

import {
	AnimationState,
	DynamicModel,
	ModelColorCorrection,
	ModelDefinition,
	ModelPropDefinition,
	ObjectDefinition,
	Vector3Input,
} from './AnimState';
import applyOffset from './AnimState/applyOffset';
import fastForwardSequence from './AnimState/fastforwardSequence';
import getStartSequenceFrame from './AnimState/getStartSequenceFrame';
import preprocessData from './AnimState/preprocessData';

// 2.5D Projection Constants matching animation data scale
const ROAD_WIDTH = 180000;
const Y_SCALE = 1000;
const SPRITE_SCALE = 125;
const CAMERA_Z_OFFSET = -200;
const FOG_REFERENCE_DISTANCE = 20000;
const cameraForward = new THREE.Vector3();
const cameraToMesh = new THREE.Vector3();

export interface FrameMetaData {
	x: number;
	y: number;
	width: number;
	height: number;
}

export type AtlasMetaData = Record<string, FrameMetaData>;

function setAtlasFrameUvs(
	uvs: Float32Array,
	frame: FrameMetaData,
	atlasWidth: number,
	atlasHeight: number,
	flip: boolean
) {
	const u0 = (frame.x + 0.5) / atlasWidth;
	const u1 = (frame.x + frame.width - 0.5) / atlasWidth;
	const v0 = (frame.y + 0.5) / atlasHeight;
	const v1 = (frame.y + frame.height - 0.5) / atlasHeight;
	const uLeft = flip ? u1 : u0;
	const uRight = flip ? u0 : u1;

	uvs[0] = uLeft;  uvs[1] = v1;
	uvs[2] = uRight; uvs[3] = v1;
	uvs[4] = uRight; uvs[5] = v0;
	uvs[6] = uLeft;  uvs[7] = v0;
}

export interface Rotation3D {
	x?: number;
	y?: number;
	z?: number;
}

export class DynamicObject {
	id: string = '';
	name: string = '';
	frame: string = '';
	x: number = 0;
	yOffset: number = 0;
	y: number = 0;
	z: number = 0;
	scale: number = 1;
	scaleX: number = 1;
	scaleY: number = 1;
	alpha: number = 1;
	brightness: number = 1;
	overlay?: string;
	rotation: number = 0;
	rotation3d: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
	billboard?: boolean;
	flip: boolean = false;
	centerY: boolean = false;
	anchor?: { x: number; y: number };
	blendMode?: 'Screen' | 'Normal';
	maskFrame?: string;
	maskDest?: { x: number; y: number; width: number; height: number };
	maskUniforms?: {
		useMask: { value: number };
		source: { value: THREE.Vector4 };
		dest: { value: THREE.Vector4 };
	};
	noCull: boolean = false;
	semp: boolean = true;
	removed: boolean = false;
	toRemove: boolean = false;

	// Screen-space position & size for speech bubbles / overlays
	pos: { x: number; y: number } = { x: 0, y: 0 };
	width: number = 0;
	height: number = 0;

	// Three.js references
	mesh?: THREE.Mesh;
	geometry?: THREE.BufferGeometry;
	material?: THREE.MeshBasicMaterial;
	lastFrame?: string;
	lastFlip?: boolean;

	constructor(
		init: Partial<DynamicObject> & {
			rotation?: number | Rotation3D;
			rot?: Rotation3D;
			rotX?: number;
			rotY?: number;
			rotZ?: number;
			baseRotation?: Rotation3D;
		} = {}
	) {
		Object.assign(this, init);
		if (init.yOffset !== undefined && init.y === undefined) {
			this.y = init.yOffset;
		}
		if (init.y !== undefined && init.yOffset === undefined) {
			this.yOffset = init.y;
		}

		// Initial 3D rotation property (x, y, z) specified in degrees, converted to radians for Three.js
		const r3d =
			init.rotation3d ||
			init.baseRotation ||
			init.rot ||
			(typeof init.rotation === 'object' && init.rotation !== null ? init.rotation : undefined);

		const degToRad = (deg?: number) =>
			typeof deg === 'number' && !isNaN(deg) ? (deg * Math.PI) / 180 : 0;

		this.rotation3d = {
			x: degToRad(r3d?.x ?? init.rotX),
			y: degToRad(r3d?.y ?? init.rotY),
			z: degToRad(r3d?.z ?? init.rotZ),
		};

		if (typeof init.rotation === 'number') {
			this.rotation = init.rotation;
		} else if (typeof init.rotation === 'object') {
			this.rotation = 0;
		}
	}

	update() {}
}

class SimpleWorld {
	fov: number;
	ORIGIN_Y: number;
	subject: DynamicObject;

	constructor(fov: number = 120, originY: number = 0.6, subject: DynamicObject) {
		this.fov = fov;
		this.ORIGIN_Y = originY;
		this.subject = subject;
	}

	setFov(degrees: number) {
		this.fov = degrees;
	}

	setSubject(subject: DynamicObject) {
		this.subject = subject;
	}
}

// Deep clone raw YAML data so we NEVER mutate the Webpack-cached module across HMR cycles
function initProcessedAnimationData(sourceData: any = {}) {
	const cloned = JSON.parse(JSON.stringify(sourceData));
	const startFrame = getStartSequenceFrame(cloned);
	const xOffset = cloned.XOffset || 0;
	const zOffset = cloned.ZOffset || 0;
	preprocessData(cloned);
	applyOffset(cloned, xOffset, zOffset);
	fastForwardSequence(cloned);
	return { data: cloned, startSequenceFrame: startFrame };
}

const { startSequenceFrame } = initProcessedAnimationData({});
export { startSequenceFrame };

export const raceSceneObjectRegistry = new Map<string, DynamicObject>();

interface CachedAssets {
	image: HTMLImageElement;
	metaData: AtlasMetaData;
	imgWidth: number;
	imgHeight: number;
}

const GLOBAL_CACHE_KEY = '__REMOTION_RACE_SCENE_ASSETS__';

function getGlobalAssetCache(): CachedAssets | null {
	if (typeof globalThis !== 'undefined' && (globalThis as any)[GLOBAL_CACHE_KEY]) {
		return (globalThis as any)[GLOBAL_CACHE_KEY];
	}
	return null;
}

function setGlobalAssetCache(cache: CachedAssets) {
	if (typeof globalThis !== 'undefined') {
		(globalThis as any)[GLOBAL_CACHE_KEY] = cache;
	}
}

function configureSpriteMaterial(
	material: THREE.MeshBasicMaterial,
	maskUniforms: NonNullable<DynamicObject['maskUniforms']>
) {
	material.onBeforeCompile = shader => {
		const vertexCommon = '#include <common>';
		const uvVertex = '#include <uv_vertex>';
		const fragmentCommon = '#include <common>';
		const mapFragment = '#include <map_fragment>';
		if (
			!shader.vertexShader.includes(vertexCommon) ||
			!shader.vertexShader.includes(uvVertex) ||
			!shader.fragmentShader.includes(fragmentCommon) ||
			!shader.fragmentShader.includes(mapFragment)
		) {
			throw new Error('Could not configure alpha masking for the RaceScene material.');
		}

		shader.uniforms.uUseMask = maskUniforms.useMask;
		shader.uniforms.uMaskSource = maskUniforms.source;
		shader.uniforms.uMaskDest = maskUniforms.dest;
		shader.vertexShader = shader.vertexShader
			.replace(
				vertexCommon,
				`${vertexCommon}
				attribute vec2 maskLocalUv;
				varying vec2 vMaskLocalCoord;`
			)
			.replace(uvVertex, `${uvVertex}
				vMaskLocalCoord = maskLocalUv;`);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				fragmentCommon,
				`${fragmentCommon}
				uniform int uUseMask;
				uniform vec4 uMaskSource;
				uniform vec4 uMaskDest;
				varying vec2 vMaskLocalCoord;`
			)
			.replace(
				mapFragment,
				`${mapFragment}
				if (uUseMask == 1) {
					float maskAlpha = 0.0;
					if (uMaskDest.z > 0.0 && uMaskDest.w > 0.0) {
						vec2 maskCoord = (vMaskLocalCoord - uMaskDest.xy) / uMaskDest.zw;
						vec2 inBounds = step(vec2(0.0), maskCoord) * step(maskCoord, vec2(1.0));
						float inside = inBounds.x * inBounds.y;
						if (inside > 0.0) {
							vec2 maskUv = uMaskSource.xy + maskCoord * uMaskSource.zw;
							maskAlpha = texture2D(map, maskUv).a * inside;
						}
					}
					diffuseColor *= maskAlpha;
				}`
			);

		// Always include the premultiplied fog adjustment inside #ifdef USE_FOG so toggling
		// scene.fog is handled entirely by Three's built-in fog define/uniforms without
		// needing to recreate or recompile sprite materials.
		const fogInclude = '#include <fog_fragment>';
		if (!shader.fragmentShader.includes(fogInclude)) {
			throw new Error('Could not configure premultiplied-alpha fog for the RaceScene material.');
		}
		shader.fragmentShader = shader.fragmentShader.replace(
			fogInclude,
			`${fogInclude}
#ifdef USE_FOG
			gl_FragColor.rgb -= fogColor * fogFactor * ( 1.0 - gl_FragColor.a );
#endif`
		);
	};
	material.customProgramCacheKey = () => 'race-scene-alpha-mask-v3-fog';
}

function configureModelColorCorrection(
	material: THREE.Material,
	correction: { exposure?: number; contrast?: number; saturation?: number; tint?: string }
) {
	const exposure = correction.exposure ?? 1;
	const contrast = correction.contrast ?? 1;
	const saturation = correction.saturation ?? 1;
	const tint = new THREE.Color(correction.tint ?? '#ffffff');
	for (const [property, value] of Object.entries({ exposure, contrast, saturation })) {
		if (!Number.isFinite(value) || value < 0) {
			throw new Error(`Model colorCorrection.${property} must be a non-negative number.`);
		}
	}

	const previousOnBeforeCompile = material.onBeforeCompile;
	const previousProgramCacheKey = material.customProgramCacheKey();
	material.onBeforeCompile = (shader, renderer) => {
		previousOnBeforeCompile.call(material, shader, renderer);
		const colorFragment = '#include <color_fragment>';
		if (!shader.fragmentShader.includes(colorFragment)) {
			throw new Error('Could not apply model color correction: shader has no color_fragment chunk.');
		}
		shader.fragmentShader = shader.fragmentShader.replace(
			colorFragment,
			`${colorFragment}
diffuseColor.rgb *= ${exposure.toPrecision(8)} * vec3(${tint.r.toPrecision(8)}, ${tint.g.toPrecision(8)}, ${tint.b.toPrecision(8)});
diffuseColor.rgb = (diffuseColor.rgb - vec3(0.5)) * ${contrast.toPrecision(8)} + vec3(0.5);
float modelColorLuminance = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
diffuseColor.rgb = mix(vec3(modelColorLuminance), diffuseColor.rgb, ${saturation.toPrecision(8)});`
		);
	};
	material.customProgramCacheKey = () =>
		`${previousProgramCacheKey}|model-color-correction:${exposure}:${contrast}:${saturation}:${tint.getHexString()}`;
}

interface ModelMaterialEntry {
	material: THREE.Material & { opacity: number };
	opacity: number;
	depthWrite: boolean;
}

interface ModelAnimationSegmentState {
	clip: THREE.AnimationClip;
	action: THREE.AnimationAction;
	durationFrames: number;
	loopCount: number;
	segment?: { offset: number; duration: number; speed: number };
}

interface ModelAnimationState {
	mixer: THREE.AnimationMixer;
	segments: ModelAnimationSegmentState[];
	delayFrames: number;
}

interface ModelEntry {
	group: THREE.Group;
	meshes: THREE.Mesh[];
	materials: ModelMaterialEntry[];
	animation?: ModelAnimationState;
	buildKey: string;
}

function parseModelLoopCount(loop: number | boolean | undefined, modelId: string): number {
	if (loop === undefined) return Infinity;
	if (typeof loop === 'boolean') return loop ? Infinity : 1;
	if (typeof loop === 'number' && !Number.isNaN(loop) && loop >= 0) {
		return loop;
	}
	throw new Error(`Model instance "${modelId}" loop must be a non-negative number or boolean.`);
}

function computeClipProgress(elapsedFrames: number, durationFrames: number, loopCount: number): number {
	if (loopCount === 0 || elapsedFrames <= 0) return 0;
	const cycleProgress = elapsedFrames / durationFrames;
	if (!Number.isFinite(loopCount)) {
		return cycleProgress % 1;
	}
	if (cycleProgress >= loopCount) {
		const remainder = loopCount % 1;
		return remainder === 0 ? 1 : remainder;
	}
	return cycleProgress % 1;
}

/** Clones model materials so per-instance opacity and color correction stay isolated. */
function collectModelMeshesAndMaterials(
	root: THREE.Object3D,
	colorCorrection: ModelColorCorrection | undefined,
	meshes: THREE.Mesh[],
	materials: ModelMaterialEntry[],
	alphaMultiplier: number = 1
) {
	root.traverse(node => {
		if (!(node instanceof THREE.Mesh)) return;
		meshes.push(node);
		const cloneMaterial = (material: THREE.Material) => {
			const cloned = material.clone() as THREE.Material & { opacity: number };
			cloned.transparent = true;
			if (colorCorrection) {
				configureModelColorCorrection(cloned, colorCorrection);
			}
			materials.push({
				material: cloned,
				opacity: cloned.opacity * alphaMultiplier,
				depthWrite: alphaMultiplier < 1 ? false : cloned.depthWrite,
			});
			return cloned;
		};
		node.material = Array.isArray(node.material)
			? node.material.map(cloneMaterial)
			: cloneMaterial(node.material);
	});
}

function parseVector3Input(
	value: Vector3Input | undefined,
	defaultValues: [number, number, number],
	fieldLabel: string
): [number, number, number] {
	if (value === undefined) {
		return [...defaultValues];
	}
	if (Array.isArray(value)) {
		if (value.length !== 3 || value.some(v => typeof v !== 'number' || !Number.isFinite(v))) {
			throw new Error(`${fieldLabel} array must contain 3 finite numbers.`);
		}
		return [value[0], value[1], value[2]];
	}
	if (typeof value === 'object' && value !== null) {
		const axes = ['x', 'y', 'z'] as const;
		return axes.map((axis, index) => {
			const axisValue = value[axis];
			if (axisValue === undefined) return defaultValues[index];
			if (typeof axisValue !== 'number' || !Number.isFinite(axisValue)) {
				throw new Error(`${fieldLabel}.${axis} must be a finite number.`);
			}
			return axisValue;
		}) as [number, number, number];
	}
	throw new Error(`${fieldLabel} must be a [x, y, z] array or { x, y, z } object.`);
}

function parsePropScale(
	value: number | Vector3Input | undefined,
	fieldLabel: string
): [number, number, number] {
	if (value === undefined) return [1, 1, 1];
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) {
			throw new Error(`${fieldLabel} must be a finite number.`);
		}
		return [value, value, value];
	}
	return parseVector3Input(value, [1, 1, 1], fieldLabel);
}

function stripRigPrefix(name: string): string {
	return name.replace(/^.*[:|/]/, '').replace(/^mixamorig[_-]?/i, '');
}

/** Finds a bone (or fallback node) matching Mixamo/rig naming variations. */
function findAttachmentNode(root: THREE.Object3D, attachTo: string): THREE.Object3D | null {
	const nodes: THREE.Object3D[] = [];
	root.traverse(node => {
		if (node !== root && node.name) {
			nodes.push(node);
		}
	});
	const orderedNodes = [
		...nodes.filter(node => (node as THREE.Bone).isBone),
		...nodes.filter(node => !(node as THREE.Bone).isBone),
	];

	const sanitizedTarget = THREE.PropertyBinding.sanitizeNodeName(attachTo);
	const lowerTarget = attachTo.toLowerCase();
	const strippedTarget = stripRigPrefix(attachTo).toLowerCase();

	const matchers: Array<(node: THREE.Object3D) => boolean> = [
		node => node.name === attachTo,
		node => node.name === sanitizedTarget,
		node => node.name.toLowerCase() === lowerTarget,
		node => stripRigPrefix(node.name).toLowerCase() === strippedTarget,
		node => {
			const lowerName = node.name.toLowerCase();
			if (!lowerName.endsWith(lowerTarget) || lowerName.length <= lowerTarget.length) {
				return false;
			}
			const boundaryChar = lowerName[lowerName.length - lowerTarget.length - 1];
			return /[_:|\-.\s]/.test(boundaryChar);
		},
	];

	for (const matches of matchers) {
		const found = orderedNodes.find(matches);
		if (found) return found;
	}
	return null;
}

/** Attaches preloaded 3D prop models to named bones on a character/model rig. */
function attachModelProps(
	modelId: string,
	modelDef: ModelDefinition,
	modelScene: THREE.Object3D,
	loadedModels: Map<string, { scene: THREE.Group; animations: THREE.AnimationClip[] }>,
	parentColorCorrection: ModelColorCorrection | undefined,
	meshes: THREE.Mesh[],
	materials: ModelMaterialEntry[]
) {
	if (modelDef.Initial?.props !== undefined && modelDef.props !== undefined) {
		throw new Error(`Model instance "${modelId}" cannot define props both on Initial and on the model root.`);
	}
	const propDefs = modelDef.Initial?.props ?? modelDef.props;
	if (!propDefs) return;
	if (!Array.isArray(propDefs)) {
		throw new Error(`Model instance "${modelId}" props must be an array.`);
	}

	propDefs.forEach((propDef: ModelPropDefinition, propIndex: number) => {
		const propLabel = `Model instance "${modelId}" prop[${propIndex}]`;
		const propModelName = propDef?.model ?? propDef?.name;
		if (!propModelName || typeof propModelName !== 'string') {
			throw new Error(`${propLabel} must define "model" referencing a preloaded Models key.`);
		}
		const sourceProp = loadedModels.get(propModelName);
		if (!sourceProp) {
			throw new Error(`${propLabel} references unknown model "${propModelName}".`);
		}
		if (!propDef.attachTo || typeof propDef.attachTo !== 'string') {
			throw new Error(`${propLabel} ("${propModelName}") must define an attachTo bone name.`);
		}

		const targetNode = findAttachmentNode(modelScene, propDef.attachTo);
		if (!targetNode) {
			const boneNames: string[] = [];
			const fallbackNames: string[] = [];
			modelScene.traverse(node => {
				if (node === modelScene || !node.name) return;
				if ((node as THREE.Bone).isBone) {
					boneNames.push(node.name);
				} else {
					fallbackNames.push(node.name);
				}
			});
			const available = boneNames.length > 0 ? boneNames : fallbackNames;
			throw new Error(
				`${propLabel} ("${propModelName}") could not find attachment node "${propDef.attachTo}". ` +
				`Available ${boneNames.length > 0 ? 'bones' : 'nodes'}: ${available.join(', ') || '(none)'}`
			);
		}

		const propAlpha = propDef.alpha ?? 1;
		if (typeof propAlpha !== 'number' || !Number.isFinite(propAlpha) || propAlpha < 0) {
			throw new Error(`${propLabel}.alpha must be a non-negative number.`);
		}
		if (propDef.rotationUnit !== undefined && propDef.rotationUnit !== 'deg' && propDef.rotationUnit !== 'rad') {
			throw new Error(`${propLabel}.rotationUnit must be "deg" or "rad".`);
		}

		const scale = parsePropScale(propDef.scale, `${propLabel}.scale`);
		const offset = parseVector3Input(propDef.offset, [0, 0, 0], `${propLabel}.offset`);
		const rotation = parseVector3Input(propDef.rotation, [0, 0, 0], `${propLabel}.rotation`);
		const rotFactor = propDef.rotationUnit === 'rad' ? 1 : Math.PI / 180;

		const propScene = cloneSkeleton(sourceProp.scene);
		collectModelMeshesAndMaterials(
			propScene,
			propDef.colorCorrection ?? parentColorCorrection,
			meshes,
			materials,
			propAlpha
		);

		const propGroup = new THREE.Group();
		propGroup.name = `${modelId}_prop_${propIndex}_${propModelName}`;
		propGroup.position.set(offset[0], offset[1], offset[2]);
		propGroup.scale.set(scale[0], scale[1], scale[2]);
		propGroup.rotation.set(
			rotation[0] * rotFactor,
			rotation[1] * rotFactor,
			rotation[2] * rotFactor
		);
		propGroup.add(propScene);
		targetNode.add(propGroup);
	});
}

async function loadAtlasAssets(): Promise<CachedAssets> {
	const cached = getGlobalAssetCache();
	if (cached) return cached;

	const atlasImgUrl = staticFile('texatlas/texatlas.png');
	const atlasMetaUrl = staticFile('texatlas/atlasmeta.cson');

	const [image, metaData] = await Promise.all([
		new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = () => resolve(img);
			img.onerror = (e) => reject(new Error('Failed to load texatlas.png: ' + e));
			img.src = atlasImgUrl;
		}),
		fetch(atlasMetaUrl).then((r) => r.json()),
	]);

	const assets: CachedAssets = {
		image,
		metaData,
		imgWidth: image.width || 5600,
		imgHeight: image.height || 5400,
	};
	setGlobalAssetCache(assets);
	return assets;
}

// --- Cached model asset loading ---
// GLB/FBX fetches and parses are cached by resolved URL across scene data updates (and remounts).
type LoadedModelAsset = { scene: THREE.Group; animations: THREE.AnimationClip[] };
type TerrainBuildResult = Awaited<ReturnType<typeof buildTerrain>>;

const modelAssetCache = new Map<string, LoadedModelAsset>();
const modelAssetPromises = new Map<string, Promise<LoadedModelAsset>>();
const sharedGltfLoader = new GLTFLoader();
const sharedFbxLoader = new FBXLoader();

function getModelAssetUrl(modelPath: unknown): string | null {
	return typeof modelPath === 'string' && modelPath.length > 0 ? staticFile(modelPath) : null;
}

function loadModelAsset(modelPath: string, modelUrl: string): Promise<LoadedModelAsset> {
	const cached = modelAssetCache.get(modelUrl);
	if (cached) return Promise.resolve(cached);
	const pending = modelAssetPromises.get(modelUrl);
	if (pending) return pending;

	const extension = modelPath.toLowerCase().split('.').pop();
	let promise: Promise<LoadedModelAsset>;
	if (extension === 'glb') {
		promise = sharedGltfLoader.loadAsync(modelUrl).then(gltf => ({
			scene: gltf.scene,
			animations: gltf.animations,
		}));
	} else if (extension === 'fbx') {
		promise = sharedFbxLoader.loadAsync(modelUrl).then(loaded => {
			const fbx = loaded as THREE.Group & { animations?: THREE.AnimationClip[] };
			return { scene: fbx, animations: fbx.animations || [] };
		});
	} else {
		promise = Promise.reject(
			new Error(`Model "${modelPath}" has unsupported format; only .glb and .fbx are supported.`)
		);
	}

	const tracked: Promise<LoadedModelAsset> = promise.then(
		asset => {
			modelAssetCache.set(modelUrl, asset);
			if (modelAssetPromises.get(modelUrl) === tracked) {
				modelAssetPromises.delete(modelUrl);
			}
			return asset;
		},
		err => {
			if (modelAssetPromises.get(modelUrl) === tracked) {
				modelAssetPromises.delete(modelUrl);
			}
			throw err;
		}
	);

	modelAssetPromises.set(modelUrl, tracked);
	return tracked;
}

function findFirstObjectDef(sequence: any[], objectId: string): ObjectDefinition | undefined {
	for (const seq of sequence) {
		const found = seq.Objects?.find((obj: any) => obj.ID === objectId);
		if (found) return found;
	}
	return undefined;
}

function findFirstModelDef(sequence: any[], modelId: string): ModelDefinition | undefined {
	for (const seq of sequence) {
		const found = seq.Models?.find((model: ModelDefinition) => model.ID === modelId);
		if (found) return found;
	}
	return undefined;
}

function resetActorFromDefinition(actor: DynamicObject, objectId: string, objectDef: ObjectDefinition) {
	const initial = objectDef.Initial || {};
	const rot3d =
		(initial as any).rotation3d ||
		(initial as any).rot ||
		(initial as any).baseRotation ||
		(typeof initial.rotation === 'object' && initial.rotation !== null ? initial.rotation : undefined);
	const degToRad = (deg?: number) =>
		typeof deg === 'number' && !isNaN(deg) ? (deg * Math.PI) / 180 : 0;
	const posY = initial.pos?.y || 0;

	actor.id = objectId;
	actor.name = objectId;
	actor.frame = initial.frame || 'default';
	actor.x = initial.pos?.x || 0;
	actor.yOffset = posY;
	actor.y = posY;
	actor.z = initial.pos?.z || 0;
	actor.scale = initial.scale || 1;
	actor.scaleX = initial.scaleX || 1;
	actor.scaleY = initial.scaleY || 1;
	actor.rotation = typeof initial.rotation === 'number' ? initial.rotation : 0;
	actor.rotation3d = {
		x: degToRad(rot3d?.x),
		y: degToRad(rot3d?.y),
		z: degToRad(rot3d?.z),
	};
	actor.billboard = initial.billboard;
	actor.alpha = initial.alpha !== undefined ? initial.alpha : 1;
	actor.brightness = initial.brightness !== undefined ? initial.brightness : 1;
	actor.overlay = initial.overlay;
	actor.anchor = initial.anchor
		? { x: initial.anchor.x ?? 0.5, y: initial.anchor.y ?? 0 }
		: undefined;
	actor.flip = initial.flip || false;
	actor.noCull = (initial as any).noCull || false;
	actor.blendMode = initial.BlendMode;
	actor.maskFrame = initial.mask?.frame;
	actor.maskDest = initial.mask?.dest ? { ...initial.mask.dest } : undefined;
	actor.centerY = (initial as any).centerY || false;
	actor.semp = true;
	actor.removed = false;
	actor.toRemove = false;
	actor.lastFrame = undefined;
	actor.lastFlip = undefined;
}

function writeActorAnchorPositions(geometry: THREE.BufferGeometry, actor: DynamicObject) {
	const anchorX = actor.anchor ? actor.anchor.x : 0.5;
	const anchorY = actor.anchor ? actor.anchor.y : (actor.centerY ? 0.5 : 0);
	const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
	const positions = posAttr.array as Float32Array;
	positions[0] = -anchorX; positions[1] = -anchorY;
	positions[3] = 1 - anchorX; positions[4] = -anchorY;
	positions[6] = 1 - anchorX; positions[7] = 1 - anchorY;
	positions[9] = -anchorX; positions[10] = 1 - anchorY;
	posAttr.needsUpdate = true;
}

function createSpriteActor(objectId: string, objectDef: ObjectDefinition, atlasTexture: THREE.Texture): DynamicObject {
	const actor = new DynamicObject({ id: objectId });
	resetActorFromDefinition(actor, objectId, objectDef);

	const maskUniforms = {
		useMask: { value: 0 },
		source: { value: new THREE.Vector4() },
		dest: { value: new THREE.Vector4() },
	};
	actor.maskUniforms = maskUniforms;

	const material = new THREE.MeshBasicMaterial({
		map: atlasTexture,
		transparent: true,
		depthWrite: false,
		depthTest: false,
		side: THREE.DoubleSide,
	});
	configureSpriteMaterial(material, maskUniforms);

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
	geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(8), 2));
	geometry.setAttribute('maskLocalUv', new THREE.BufferAttribute(new Float32Array([
		0, 0,
		1, 0,
		1, 1,
		0, 1,
	]), 2));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	writeActorAnchorPositions(geometry, actor);

	const mesh = new THREE.Mesh(geometry, material);
	mesh.frustumCulled = false;
	actor.mesh = mesh;
	actor.geometry = geometry;
	actor.material = material;
	return actor;
}

function createInitialModelState(modelId: string, modelDef: ModelDefinition): DynamicModel {
	const initial = modelDef.Initial || ({} as NonNullable<ModelDefinition['Initial']>);
	const initialPosition = initial.position || {};
	const initialRotation = initial.rotation;
	return {
		id: modelId,
		x: initialPosition.x || 0,
		y: initialPosition.y || 0,
		z: initialPosition.z || 0,
		scale: initial.scale ?? 1,
		alpha: initial.alpha ?? 1,
		rotationX: (typeof initialRotation === 'object' ? initialRotation.x || 0 : 0) * Math.PI / 180,
		rotationY: (typeof initialRotation === 'object' ? initialRotation.y || 0 : 0) * Math.PI / 180,
		rotationZ: (typeof initialRotation === 'number'
			? initialRotation
			: typeof initialRotation === 'object' ? initialRotation.z || 0 : 0) * Math.PI / 180,
		flip: initial.flip || false,
		animationFrame: 0,
	};
}

function collectNeededModelKeys(modelDefs: Map<string, ModelDefinition>): Set<string> {
	const needed = new Set<string>();
	for (const modelDef of modelDefs.values()) {
		if (typeof modelDef.Initial?.name === 'string') needed.add(modelDef.Initial.name);
		const propDefs = modelDef.Initial?.props ?? modelDef.props;
		if (Array.isArray(propDefs)) {
			for (const prop of propDefs) {
				const key = prop?.model ?? prop?.name;
				if (typeof key === 'string') needed.add(key);
			}
		}
	}
	return needed;
}

function computeModelBuildKey(modelDef: ModelDefinition, animationData: any, fps: number): string {
	const modelMap = animationData.Models || {};
	const assetPaths: Record<string, unknown> = {};
	if (typeof modelDef.Initial?.name === 'string') {
		assetPaths[modelDef.Initial.name] = modelMap[modelDef.Initial.name];
	}
	const propDefs = modelDef.Initial?.props ?? modelDef.props;
	if (Array.isArray(propDefs)) {
		for (const prop of propDefs) {
			const key = prop?.model ?? prop?.name;
			if (typeof key === 'string') assetPaths[key] = modelMap[key];
		}
	}
	const initial = (modelDef.Initial ?? {}) as any;
	// Only fields that change the cloned rig, attached props, materials or animation actions
	// belong in buildKey. Transform/opacity fields (position, scale, alpha, flip, rotation) are
	// applied every frame via modelStates/updateModel and never rebuild ModelEntry.
	return JSON.stringify({
		name: initial.name ?? null,
		colorCorrection: initial.colorCorrection ?? null,
		animations: initial.animations ?? null,
		animationIndex: initial.animationIndex ?? null,
		animationOffset: initial.animationOffset ?? null,
		animationDuration: initial.animationDuration ?? null,
		animationSpeed: initial.animationSpeed ?? null,
		animationDelay: initial.animationDelay ?? null,
		duration: initial.duration ?? null,
		loop: initial.loop ?? null,
		initialProps: initial.props ?? null,
		props: modelDef.props ?? null,
		assetPaths,
		fps,
	});
}

function getRequiredModelKeysForInstance(modelDef: ModelDefinition): string[] {
	const keys: string[] = [];
	if (typeof modelDef.Initial?.name === 'string') keys.push(modelDef.Initial.name);
	const propDefs = modelDef.Initial?.props ?? modelDef.props;
	if (Array.isArray(propDefs)) {
		for (const prop of propDefs) {
			const key = prop?.model ?? prop?.name;
			if (typeof key === 'string') keys.push(key);
		}
	}
	return keys;
}

function disposeModelEntry(scene: THREE.Scene, entry: ModelEntry) {
	scene.remove(entry.group);
	entry.animation?.mixer.stopAllAction();
	entry.animation?.mixer.uncacheRoot(entry.group);
	for (const { material } of entry.materials) {
		material.dispose();
	}
}

function createModelEntry(
	modelId: string,
	modelDef: ModelDefinition,
	loadedModels: Map<string, LoadedModelAsset>,
	fps: number,
	buildKey: string
): ModelEntry {
	if (!modelDef?.Initial?.name) {
		throw new Error(`Model instance "${modelId}" must define Initial.name.`);
	}
	const sourceModel = loadedModels.get(modelDef.Initial.name);
	if (!sourceModel) {
		throw new Error(`Model instance "${modelId}" references unknown model "${modelDef.Initial.name}".`);
	}

	const modelMeshes: THREE.Mesh[] = [];
	const modelMaterials: ModelMaterialEntry[] = [];
	const group = new THREE.Group();
	const mixer = new THREE.AnimationMixer(group);

	try {
		const modelScene = cloneSkeleton(sourceModel.scene);
		const colorCorrection = modelDef.Initial.colorCorrection;
		collectModelMeshesAndMaterials(modelScene, colorCorrection, modelMeshes, modelMaterials);
		attachModelProps(
			modelId,
			modelDef,
			modelScene,
			loadedModels,
			colorCorrection,
			modelMeshes,
			modelMaterials
		);
		group.add(modelScene);

		let animation: ModelAnimationState | undefined;

		// --- New: animations[] array path ---
		if (modelDef.Initial.animations !== undefined) {
			if (!Array.isArray(modelDef.Initial.animations) || modelDef.Initial.animations.length === 0) {
				throw new Error(`Model instance "${modelId}" animations must be a non-empty array.`);
			}
			// Reject mixing animations[] with legacy flat fields
			if (
				modelDef.Initial.animationIndex !== undefined ||
				modelDef.Initial.animationOffset !== undefined ||
				modelDef.Initial.animationDuration !== undefined ||
				modelDef.Initial.animationSpeed !== undefined ||
				modelDef.Initial.loop !== undefined
			) {
				throw new Error(`Model instance "${modelId}" cannot combine animations[] with legacy animationIndex/loop fields.`);
			}

			const animationDelay = modelDef.Initial.animationDelay ?? 0;
			if (!Number.isFinite(animationDelay) || animationDelay < 0) {
				throw new Error(`Model instance "${modelId}" animationDelay must be a non-negative number.`);
			}

			const segments: ModelAnimationSegmentState[] = [];
			let totalDelayFrames = 0;

			for (let si = 0; si < modelDef.Initial.animations.length; si++) {
				const seg = modelDef.Initial.animations[si];
				const segLabel = `Model instance "${modelId}" animations[${si}]`;

				if (!Number.isInteger(seg.index) || seg.index < 0 || seg.index >= sourceModel.animations.length) {
					throw new Error(
						`${segLabel} has invalid index ${seg.index}; ` +
						`model "${modelDef.Initial.name}" has ${sourceModel.animations.length} animation(s).`
					);
				}
				const clip = sourceModel.animations[seg.index];
				const offset = seg.offset ?? 0;
				const duration = seg.duration ?? (1 - offset);
				const speed = seg.speed ?? 1;

				if (!Number.isFinite(offset) || offset < 0 || offset >= 1) {
					throw new Error(`${segLabel} offset must be in [0, 1).`);
				}
				if (!Number.isFinite(duration) || duration <= 0 || offset + duration > 1 + 1e-9) {
					throw new Error(`${segLabel} duration must be positive and fit within [offset, 1].`);
				}
				if (!Number.isFinite(speed) || speed <= 0) {
					throw new Error(`${segLabel} speed must be a positive number.`);
				}
				if (seg.transition !== undefined && seg.transition !== 0) {
					throw new Error(`${segLabel} transition must be 0 (hard cut); blending is not yet supported.`);
				}

				const loopCount = parseModelLoopCount(seg.loop, `${segLabel}`);
				const durationFrames = clip.duration * fps * duration / speed;

				if (!Number.isFinite(durationFrames) || durationFrames <= 0) {
					throw new Error(`${segLabel} computed durationFrames is not positive.`);
				}

				// First segment: delay is in units of that segment's duration
				if (si === 0) {
					totalDelayFrames = animationDelay * durationFrames;
					if (!Number.isFinite(totalDelayFrames)) {
						throw new Error(`Model instance "${modelId}" animationDelay is too large.`);
					}
				}

				const action = mixer.clipAction(clip);
				action.setLoop(THREE.LoopOnce, 1);
				action.clampWhenFinished = true;
				action.play();

				segments.push({
					clip,
					action,
					durationFrames,
					loopCount,
					segment: { offset, duration, speed },
				});
			}

			animation = { mixer, segments, delayFrames: totalDelayFrames };

		// --- Legacy: flat animationIndex path ---
		} else {
			const animationIndex = modelDef.Initial.animationIndex;
			if (animationIndex !== undefined) {
				if (!Number.isInteger(animationIndex) || animationIndex < 0 || animationIndex >= sourceModel.animations.length) {
					throw new Error(
						`Model instance "${modelId}" has invalid animationIndex ${animationIndex}; ` +
						`model "${modelDef.Initial.name}" has ${sourceModel.animations.length} animation(s).`
					);
				}
				const clip = sourceModel.animations[animationIndex];
				const initial = modelDef.Initial;
				const hasSegmentSettings =
					initial.animationOffset !== undefined ||
					initial.animationDuration !== undefined ||
					initial.animationSpeed !== undefined;
				const animationDelay = initial.animationDelay ?? 0;
				if (!Number.isFinite(animationDelay) || animationDelay < 0) {
					throw new Error(`Model instance "${modelId}" animationDelay must be a non-negative number of animation durations.`);
				}
				let durationFrames = initial.duration ?? clip.duration * fps;
				let segment: { offset: number; duration: number; speed: number } | undefined;
				if (hasSegmentSettings) {
					if (initial.duration !== undefined) {
						throw new Error(
							`Model instance "${modelId}" cannot combine legacy duration with normalized animation settings.`
						);
					}
					const offset = initial.animationOffset ?? 0;
					const duration = initial.animationDuration ?? (1 - offset);
					const speed = initial.animationSpeed ?? 1;
					if (!Number.isFinite(offset) || offset < 0 || offset >= 1) {
						throw new Error(`Model instance "${modelId}" animationOffset must be in [0, 1).`);
					}
					if (!Number.isFinite(duration) || duration <= 0 || offset + duration > 1 + 1e-9) {
						throw new Error(
							`Model instance "${modelId}" animationDuration must be positive and fit between animationOffset and 1.`
						);
					}
					if (!Number.isFinite(speed) || speed <= 0) {
						throw new Error(`Model instance "${modelId}" animationSpeed must be a positive number.`);
					}
					segment = { offset, duration, speed };
					durationFrames = clip.duration * fps * duration / speed;
				}
				if (!Number.isFinite(durationFrames) || durationFrames <= 0) {
					throw new Error(`Model instance "${modelId}" animation duration must be positive.`);
				}
				const delayFrames = animationDelay * durationFrames;
				if (!Number.isFinite(delayFrames)) {
					throw new Error(`Model instance "${modelId}" animationDelay is too large.`);
				}
				const loopCount = parseModelLoopCount(modelDef.Initial.loop, modelId);
				const action = mixer.clipAction(clip);
				action.setLoop(THREE.LoopOnce, 1);
				action.clampWhenFinished = true;
				action.play();
				animation = {
					mixer,
					segments: [{ clip, action, durationFrames, loopCount, segment }],
					delayFrames,
				};
			} else if (
				modelDef.Initial.duration !== undefined ||
				modelDef.Initial.animationOffset !== undefined ||
				modelDef.Initial.animationDuration !== undefined ||
				modelDef.Initial.animationSpeed !== undefined ||
				modelDef.Initial.animationDelay !== undefined ||
				modelDef.Initial.loop !== undefined
			) {
				throw new Error(`Model instance "${modelId}" must set animationIndex (or animations[]) to use animation playback settings.`);
			}
		}

		return { group, meshes: modelMeshes, materials: modelMaterials, animation, buildKey };
	} catch (err) {
		mixer.stopAllAction();
		mixer.uncacheRoot(group);
		for (const { material } of modelMaterials) {
			material.dispose();
		}
		throw err;
	}
}

function collectSceneDefs(nextData: any) {
	const sequence: any[] = Array.isArray(nextData.Sequence) ? nextData.Sequence : [];
	const startSeqIdx =
		nextData.HidePrevious && nextData.StartSequence
			? sequence.findIndex((x: any) => nextData.StartSequence === x.EventID)
			: 0;
	const endSeqIdx = nextData.EndSequence
		? sequence.findIndex((x: any) => nextData.EndSequence === x.EventID)
		: sequence.length - 1;
	const activeSequence = sequence.slice(startSeqIdx, endSeqIdx + 1);

	const allObjects = new Set<string>();
	const allModelIds = new Set<string>();
	activeSequence.forEach((seq: any) => {
		seq.Objects?.forEach((obj: any) => allObjects.add(obj.ID));
		seq.Models?.forEach((model: any) => allModelIds.add(model.ID));
	});

	const objectDefs = new Map<string, ObjectDefinition>();
	for (const objectId of allObjects) {
		const objectDef = findFirstObjectDef(sequence, objectId);
		if (objectDef) objectDefs.set(objectId, objectDef);
	}
	const modelDefs = new Map<string, ModelDefinition>();
	for (const modelId of allModelIds) {
		const modelDef = findFirstModelDef(sequence, modelId);
		if (modelDef) modelDefs.set(modelId, modelDef);
	}
	return { objectDefs, modelDefs, neededModelKeys: collectNeededModelKeys(modelDefs) };
}

interface RaceSceneContext {
	renderer: THREE.WebGLRenderer;
	scene: THREE.Scene;
	camera: THREE.PerspectiveCamera;
	world: SimpleWorld;
	cameraSubject: DynamicObject;
	actors: DynamicObject[];
	actorMap: Map<string, DynamicObject>;
	animationState: AnimationState | null;
	atlasTexture: THREE.Texture;
	atlasMetaData: AtlasMetaData;
	imgWidth: number;
	imgHeight: number;
	models: Map<string, ModelEntry>;
	modelStates: Map<string, DynamicModel>;
	terrain: TerrainBuildResult | null;
	terrainPosition: { x: number; y: number; z: number } | null;
	fogKey: string;
}

/** Applies processed animation data to the persistent Three.js scene graph synchronously. */
function applySceneGraphUpdates(
	target: RaceSceneContext,
	nextData: any,
	camSprite: string,
	objectDefs: Map<string, ObjectDefinition>,
	modelDefs: Map<string, ModelDefinition>,
	neededModelKeys: Set<string>,
	fps: number
) {
	const { scene } = target;
	const modelMap = nextData.Models || {};

	// Gather already-loaded model assets from cache keyed by their Models map key.
	const loadedModels = new Map<string, LoadedModelAsset>();
	for (const key of neededModelKeys) {
		const modelPath = modelMap[key];
		const modelUrl = getModelAssetUrl(modelPath);
		const asset = modelUrl ? modelAssetCache.get(modelUrl) : undefined;
		if (asset) loadedModels.set(key, asset);
	}

	// Fog: Three toggles USE_FOG automatically when scene.fog changes between null and FogExp2
	// because material.fog is true by default and materials carry USE_FOG in customProgramCacheKey-safe
	// parameters. When only density/color change (same program cache key), mark materials so
	// refreshMaterial uploads the new fog uniforms even for a single-material scene.
	const fogEnabled = typeof nextData.FogFactor === 'number' && nextData.FogFactor > 0;
	const fogKey = JSON.stringify([nextData.FogFactor ?? null, nextData.FogColor ?? null]);
	if (fogEnabled) {
		const density = Math.sqrt(nextData.FogFactor) / FOG_REFERENCE_DISTANCE;
		const fogColor = new THREE.Color();
		if (typeof nextData.FogColor === 'number') {
			fogColor.setHex(nextData.FogColor, THREE.LinearSRGBColorSpace);
		} else {
			fogColor.setStyle(nextData.FogColor ?? '#ffffff', THREE.LinearSRGBColorSpace);
		}
		if (scene.fog instanceof THREE.FogExp2) {
			scene.fog.color.copy(fogColor);
			scene.fog.density = density;
		} else {
			scene.fog = new THREE.FogExp2(fogColor, density);
		}
	} else {
		scene.fog = null;
	}
	if (fogKey !== target.fogKey) {
		target.fogKey = fogKey;
		for (const actor of target.actorMap.values()) {
			if (actor.material) actor.material.needsUpdate = true;
		}
		for (const model of target.models.values()) {
			for (const { material } of model.materials) material.needsUpdate = true;
		}
	}

	// Actors: remove deleted IDs, reset surviving ones to Initial defaults, create new ones.
	for (const [objectId, actor] of Array.from(target.actorMap.entries())) {
		if (!objectDefs.has(objectId)) {
			if (actor.mesh) scene.remove(actor.mesh);
			actor.geometry?.dispose();
			actor.material?.dispose();
			target.actorMap.delete(objectId);
			if (raceSceneObjectRegistry.get(objectId) === actor) {
				raceSceneObjectRegistry.delete(objectId);
			}
		}
	}
	const nextActors: DynamicObject[] = [];
	for (const [objectId, objectDef] of objectDefs) {
		let actor = target.actorMap.get(objectId);
		if (actor) {
			resetActorFromDefinition(actor, objectId, objectDef);
			if (actor.geometry) writeActorAnchorPositions(actor.geometry, actor);
		} else {
			actor = createSpriteActor(objectId, objectDef, target.atlasTexture);
			scene.add(actor.mesh!);
			target.actorMap.set(objectId, actor);
		}
		raceSceneObjectRegistry.set(objectId, actor);
		nextActors.push(actor);
	}
	target.actors.length = 0;
	for (const actor of nextActors) target.actors.push(actor);

	// Models: remove deleted IDs, reuse entries whose build inputs are unchanged, rebuild changed ones.
	for (const modelId of Array.from(target.models.keys())) {
		if (!modelDefs.has(modelId)) {
			const entry = target.models.get(modelId)!;
			disposeModelEntry(scene, entry);
			target.models.delete(modelId);
			target.modelStates.delete(modelId);
		}
	}
	const nextModelStates = new Map<string, DynamicModel>();
	for (const [modelId, modelDef] of modelDefs) {
		const existing = target.models.get(modelId);
		const buildKey = computeModelBuildKey(modelDef, nextData, fps);
		if (existing && existing.buildKey === buildKey) {
			nextModelStates.set(modelId, createInitialModelState(modelId, modelDef));
			continue;
		}
		// If referenced GLB/FBX assets are still being fetched, keep the current instance visible
		// and retry once loads complete (runDataUpdate schedules an apply after loading).
		const requiredKeys = getRequiredModelKeysForInstance(modelDef);
		const allAssetsReady = requiredKeys.every(key => loadedModels.has(key));
		if (!allAssetsReady) {
			if (existing) {
				nextModelStates.set(modelId, createInitialModelState(modelId, modelDef));
			}
			continue;
		}
		try {
			const entry = createModelEntry(modelId, modelDef, loadedModels, fps, buildKey);
			scene.add(entry.group);
			target.models.set(modelId, entry);
			if (existing) disposeModelEntry(scene, existing);
			nextModelStates.set(modelId, createInitialModelState(modelId, modelDef));
		} catch (err) {
			// Keep the previous last-good model instance on rebuild errors (never crash the Player).
			console.error(`Failed to build model instance "${modelId}":`, err);
			if (existing) {
				nextModelStates.set(modelId, createInitialModelState(modelId, modelDef));
			}
		}
	}
	for (const modelId of Array.from(target.modelStates.keys())) {
		if (!nextModelStates.has(modelId)) target.modelStates.delete(modelId);
	}
	for (const [modelId, state] of nextModelStates) {
		target.modelStates.set(modelId, state);
	}

	// Reset camera & world base values before applying keyframed state via AnimationState.
	const cs = target.cameraSubject;
	cs.frame = camSprite;
	cs.x = 0;
	cs.yOffset = 0;
	cs.y = 0;
	cs.z = 1000;
	cs.scale = 1;
	cs.rotation = 0;
	cs.semp = true;
	cs.alpha = 0;

	target.world.fov = nextData.FOV || 120;
	target.world.ORIGIN_Y = nextData.ORIGIN_Y || 0.6;

	const animationState = new AnimationState(JSON.parse(JSON.stringify(nextData)));
	animationState.setActors(target.actorMap);
	animationState.setModels(target.modelStates);
	animationState.setCameraSubject(cs);
	animationState.setWorld(target.world as any);
	target.animationState = animationState;
}

export const RaceScene: React.FC<{
	data?: Object;
	cameraSubjectSprite?: string;
	passive?: boolean;
	[key: string]: any;
}> = ({ data, cameraSubjectSprite = 'dot' }) => {
	const containerRef = useRef<HTMLDivElement>(null);
	const { width, height, fps } = useVideoConfig();
	const frame = useCurrentFrame();
	const { data: animationData } = useMemo(
		() => initProcessedAnimationData(data ?? {}),
		[data]
	);

	const [isReady, setIsReady] = useState(false);
	// Bumped after async asset loads complete to guarantee a repaint even when paused.
	const [, forceRepaint] = useState(0);
	const [initializationError, setInitializationError] = useState<Error | null>(null);
	const [handle] = useState(() => delayRender('Loading Three.js race scene...'));

	const threeRef = useRef<RaceSceneContext | null>(null);
	const isMountedRef = useRef(false);
	const isReadyRef = useRef(false);
	const atlasReadyRef = useRef(false);
	const terrainRequestIdRef = useRef(0);
	const appliedTerrainKeyRef = useRef<string | null>(null);
	const fpsRef = useRef(fps);
	const renderFrameRef = useRef<() => void>(() => {});
	const runDataUpdateRef = useRef<(nextData: any, camSprite: string) => Promise<void> | void>(() => {});

	fpsRef.current = fps;
	const latestRef = useRef({ animationData, cameraSubjectSprite, frame, width, height });
	latestRef.current = { animationData, cameraSubjectSprite, frame, width, height };

	// Render current state deterministically for the latest frame.
	const renderSceneFrame = () => {
		if (!isReadyRef.current || !threeRef.current) return;

		const {
			renderer,
			scene,
			camera,
			world,
			cameraSubject,
			actors,
			animationState,
			atlasMetaData,
			imgWidth,
			imgHeight,
			models,
			modelStates,
			terrain,
			terrainPosition,
		} = threeRef.current;
		if (!animationState) return;

		const { animationData: currentAnimationData, frame: currentFrame, width: viewWidth, height: viewHeight } = latestRef.current;

		// 1. Advance animation state deterministically for current frame
		animationState.updateActors(currentFrame);

		// 2. Camera settings
		const scaleX_world = ROAD_WIDTH / (viewHeight * 0.5);
		const scaleY_world = (Y_SCALE * world.ORIGIN_Y) / (viewHeight * 0.5);
		if (terrain && terrainPosition) {
			terrain.mesh.position.set(
				terrainPosition.x * scaleX_world,
				terrainPosition.y * scaleY_world,
				-terrainPosition.z
			);
			terrain.mesh.scale.set(scaleX_world, scaleY_world, 1);
		}

		const camX_3d = (cameraSubject.x || 0) * scaleX_world;
		const camY_3d = ((cameraSubject.yOffset ?? cameraSubject.y) || 0) * scaleY_world;
		const camZ_3d = -((cameraSubject.z || 0) + CAMERA_Z_OFFSET);

		camera.position.set(camX_3d, camY_3d, camZ_3d);
		const co = currentAnimationData.cameraOrientation;
		if (co) {
			const d = Math.PI / 180;
			camera.rotation.order = 'YXZ';   // yaw first, then pitch, then roll
			camera.rotation.set((co.x || 0) * d, (co.y || 0) * d, (co.z || 0) * d);
		} else {
			camera.lookAt(camX_3d, camY_3d, camZ_3d - 1000);
		}
		camera.fov = world.fov;
		if (Math.abs(world.ORIGIN_Y - 0.5) > 0.001) {
			camera.setViewOffset(viewWidth, viewHeight, 0, (world.ORIGIN_Y - 0.5) * viewHeight, viewWidth, viewHeight);
		} else {
			camera.clearViewOffset();
		}
		camera.updateProjectionMatrix();

		const cameraBillboardQuaternion = new THREE.Quaternion().setFromEuler(
			new THREE.Euler(
				((co?.x ?? 0) * Math.PI) / 180,
				((co?.y ?? 0) * Math.PI) / 180,
				((co?.z ?? 0) * Math.PI) / 180,
				'YXZ'
			)
		);

		const fovRad = (camera.fov * Math.PI) / 180;
		const cameraDepth = 1 / Math.tan(fovRad / 2);

		// 3. Update all actors in 3D space
		camera.getWorldDirection(cameraForward);
		for (const actor of actors) {
			const mesh = actor.mesh;
			const geometry = actor.geometry;
			const material = actor.material;
			if (!mesh || !geometry || !material) continue;

			const frameData = atlasMetaData[actor.frame];
			const isVisible =
				actor.alpha > 0.001 &&
				!actor.removed &&
				!actor.toRemove &&
				!!frameData;

			if (!isVisible) {
				mesh.visible = false;
				continue;
			}
			mesh.visible = true;

			const scale = (actor.scale || 1) * SPRITE_SCALE;
			const sx = actor.scaleX || 1;
			const sy = actor.scaleY || 1;

			// World 3D dimensions
			const W_3d = (frameData.width * scale * sx) / (viewHeight * 0.5);
			const H_3d = (frameData.height * scale * sy) / (viewHeight * 0.5);

			// Update UVs ONLY if frame or flip state changed
			if (actor.frame !== actor.lastFrame || actor.flip !== actor.lastFlip) {
				actor.lastFrame = actor.frame;
				actor.lastFlip = actor.flip;

				const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
				const uvArr = uvAttr.array as Float32Array;
				setAtlasFrameUvs(uvArr, frameData, imgWidth, imgHeight, actor.flip);
				uvAttr.needsUpdate = true;
			}

			// Apply sizing directly to mesh scale without touching vertex buffers
			mesh.scale.set(W_3d, H_3d, 1);

			// Position & rotation
			const actorX_3d = (actor.x || 0) * scaleX_world;
			const actorY_3d = ((actor.yOffset ?? actor.y) || 0) * scaleY_world;
			const actorZ_3d = -(actor.z || 0);

			mesh.position.set(actorX_3d, actorY_3d, actorZ_3d);

			const localRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(
				actor.rotation3d.x || 0,
				actor.rotation3d.y || 0,
				(actor.rotation3d.z || 0) - actor.rotation * Math.PI / 180,
				'YXZ'
			));
			if (actor.billboard ?? currentAnimationData.Billboard ?? false) {
				mesh.quaternion.copy(cameraBillboardQuaternion).multiply(localRotation);
			} else {
				mesh.quaternion.copy(localRotation);
			}

			// Material properties
			material.opacity = Math.max(0, Math.min(1, actor.alpha !== undefined ? actor.alpha : 1));
			material.color.set(actor.overlay ?? 0xffffff).multiplyScalar(actor.brightness ?? 1);
			const maskUniforms = actor.maskUniforms;
			const maskFrameData = atlasMetaData[actor.maskFrame || actor.frame];
			if (maskUniforms && actor.maskDest && maskFrameData) {
				maskUniforms.useMask.value = 1;
				maskUniforms.source.value.set(
					(maskFrameData.x + 0.5) / imgWidth,
					(maskFrameData.y + 0.5) / imgHeight,
					(maskFrameData.width - 1) / imgWidth,
					(maskFrameData.height - 1) / imgHeight
				);
				maskUniforms.dest.value.set(
					actor.maskDest.x,
					actor.maskDest.y,
					actor.maskDest.width,
					actor.maskDest.height
				);
			} else if (maskUniforms) {
				maskUniforms.useMask.value = 0;
			}
			// Blend premultiplied texture RGB directly instead of multiplying it by alpha again.
			material.blending = THREE.CustomBlending;
			material.blendEquation = THREE.AddEquation;
			material.blendSrc = THREE.OneFactor;
			material.blendDst =
				actor.blendMode === 'Screen' ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
			material.blendEquationAlpha = THREE.AddEquation;
			material.blendSrcAlpha = THREE.OneFactor;
			material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;

			// Deterministic back-to-front rendering order based on camera view depth.
			cameraToMesh.subVectors(mesh.position, camera.position);
			const depth = cameraToMesh.dot(cameraForward);
			mesh.renderOrder = -Math.round(depth * 10);

			// Screen coordinates projection for speech bubble / overlay registry
			const dz = (actor.z || 0) - ((cameraSubject.z || 0) + CAMERA_Z_OFFSET);
			if (dz > 0) {
				const anchorX = actor.anchor ? actor.anchor.x : 0.5;
				const anchorY = actor.anchor ? actor.anchor.y : (actor.centerY ? 0.5 : 0);

				const scalingFactor = cameraDepth / dz;
				const destW = frameData.width * scalingFactor * scale * sx;
				const destH = frameData.height * scalingFactor * scale * sy;
				const screenX = viewWidth * 0.5 + ((actor.x || 0) - (cameraSubject.x || 0)) * ROAD_WIDTH * scalingFactor;
				const screenY =
					viewHeight * world.ORIGIN_Y -
					(((actor.yOffset ?? actor.y) || 0) - ((cameraSubject.yOffset ?? cameraSubject.y) || 0)) *
						(Y_SCALE * world.ORIGIN_Y) *
						scalingFactor;

				actor.pos = {
					x: screenX - destW * anchorX,
					y: screenY - destH * anchorY,
				};
				actor.width = destW;
				actor.height = destH;
			}
		}

		for (const [modelId, model] of models) {
			const state = modelStates.get(modelId);
			if (!state) continue;

			const alpha = Math.max(0, Math.min(1, state.alpha));
			model.group.visible = alpha > 0.001;
			model.group.position.set(
				state.x * scaleX_world,
				state.y * scaleY_world,
				-state.z
			);
			model.group.scale.set(
				state.scale * (state.flip ? -1 : 1),
				state.scale,
				state.scale
			);
			model.group.rotation.set(state.rotationX, state.rotationY, state.rotationZ);
			const renderOrder = -Math.round(state.z * 10);
			for (const mesh of model.meshes) {
				mesh.renderOrder = renderOrder;
			}
			for (const { material, opacity, depthWrite } of model.materials) {
				material.opacity = opacity * alpha;
				material.depthWrite = alpha < 1 ? false : depthWrite;
			}
			if (model.animation) {
				const { mixer, segments, delayFrames } = model.animation;
				const elapsedFrames = Math.max(0, state.animationFrame - delayFrames);

				// Walk the segment chain to find which segment is active
				let remaining = elapsedFrames;
				let activeSegment: ModelAnimationSegmentState | null = null;
				let activeProgress = 0;

				for (const seg of segments) {
					const totalSegFrames = seg.durationFrames * (Number.isFinite(seg.loopCount) ? seg.loopCount : Infinity);
					if (remaining < totalSegFrames || !Number.isFinite(totalSegFrames)) {
						activeSegment = seg;
						activeProgress = computeClipProgress(remaining, seg.durationFrames, seg.loopCount);
						break;
					}
					remaining -= Number.isFinite(totalSegFrames) ? totalSegFrames : remaining;
				}

				// If we've exhausted all segments, clamp to the last one at progress=1
				if (!activeSegment) {
					activeSegment = segments[segments.length - 1];
					activeProgress = 1;
				}

				const { clip, action, segment } = activeSegment;
				const targetTime = segment
					? clip.duration * (segment.offset + segment.duration * activeProgress)
					: clip.duration * activeProgress;
				action.paused = false;
				action.time = targetTime;
				mixer.update(0);
			}
		}

		// 4. Render current frame deterministically
		renderer.render(scene, camera);
	};
	renderFrameRef.current = renderSceneFrame;

	// Incrementally apply processed data to the persistent Three.js scene graph.
	// Returns void if everything was applied synchronously (all needed models cached),
	// or a Promise that resolves once uncached models finish loading and are applied.
	const runDataUpdate = (nextData: any, camSprite: string): Promise<void> | void => {
		const current = threeRef.current;
		if (!current || !atlasReadyRef.current) return;
		const { neededModelKeys } = collectSceneDefs(nextData);

		const pendingLoads: Promise<unknown>[] = [];
		for (const assetKey of neededModelKeys) {
			const modelPath = (nextData.Models || {})[assetKey];
			const modelUrl = getModelAssetUrl(modelPath);
			if (!modelUrl || typeof modelPath !== 'string') continue;
			if (!modelAssetCache.has(modelUrl)) {
				pendingLoads.push(
					loadModelAsset(modelPath, modelUrl).catch(err => {
						console.error(`Failed to load model "${assetKey}" from "${modelPath}":`, err);
					})
				);
			}
		}

		// Always apply latestRef so async completions can never overwrite newer edits with stale closures.
		const applyLatestSceneGraph = () => {
			const ctx = threeRef.current;
			if (!isMountedRef.current || !ctx || !atlasReadyRef.current) return;
			const latest = latestRef.current;
			const defs = collectSceneDefs(latest.animationData);
			try {
				applySceneGraphUpdates(
					ctx,
					latest.animationData,
					latest.cameraSubjectSprite,
					defs.objectDefs,
					defs.modelDefs,
					defs.neededModelKeys,
					fpsRef.current
				);
			} catch (err) {
				console.error('Failed to apply RaceScene data update:', err);
			}
		};

		// Terrain rebuilds are decoupled and only run when the Terrain config itself changes.
		const terrainKey = JSON.stringify(nextData.Terrain ?? null);
		if (terrainKey !== appliedTerrainKeyRef.current) {
			appliedTerrainKeyRef.current = terrainKey;
			const terrainBuildId = ++terrainRequestIdRef.current;
			const terrainCfg = nextData.Terrain;
			if (!terrainCfg) {
				if (current.terrain) {
					current.scene.remove(current.terrain.mesh);
					current.terrain.dispose();
					current.terrain = null;
					current.terrainPosition = null;
					resetTerrainHeightAt();
				}
			} else {
				(async () => {
					try {
						const terrain = await buildTerrain(terrainCfg, current.renderer);
						if (!isMountedRef.current || terrainBuildId !== terrainRequestIdRef.current || threeRef.current !== current) {
							terrain.dispose();
							return;
						}
						if (current.terrain) {
							current.scene.remove(current.terrain.mesh);
							current.terrain.dispose();
						}
						current.terrain = terrain;
						current.terrainPosition = terrain.position;
						current.scene.add(terrain.mesh);
						renderFrameRef.current();
					} catch (err) {
						console.error('Failed to build terrain:', err);
					}
				})();
			}
		}

		// Fast path: everything needed is cached -> apply synchronously before browser paint.
		// The render useLayoutEffect declared below paints in the same layout-effects pass.
		if (pendingLoads.length === 0) {
			applyLatestSceneGraph();
			return;
		}

		// Slow path (uncached models): keep the last frame visible on the canvas while loading,
		// then swap scene-graph entries atomically and paint immediately.
		return (async () => {
			await Promise.all(pendingLoads);
			if (!isMountedRef.current || threeRef.current !== current) return;
			applyLatestSceneGraph();
			renderFrameRef.current();
			forceRepaint(n => n + 1);
		})();
	};
	runDataUpdateRef.current = runDataUpdate;

	// Mount-only setup: create WebGLRenderer, canvas, scene, camera and atlas texture once.
	useEffect(() => {
		isMountedRef.current = true;
		isReadyRef.current = false;
		atlasReadyRef.current = false;
		appliedTerrainKeyRef.current = null;
		let isMounted = true;
		let hasContinued = false;
		const safeContinueRender = () => {
			if (!hasContinued) {
				hasContinued = true;
				continueRender(handle);
			}
		};

		const container = containerRef.current;
		if (!container) {
			isMountedRef.current = false;
			safeContinueRender();
			return;
		}

		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		canvas.style.width = '100%';
		canvas.style.height = '100%';
		canvas.style.position = 'absolute';
		canvas.style.top = '0';
		canvas.style.left = '0';
		container.appendChild(canvas);

		const initialData = latestRef.current.animationData;
		const renderer = new THREE.WebGLRenderer({
			canvas,
			alpha: true,
			premultipliedAlpha: true,
			antialias: true,
			powerPreference: 'high-performance',
		});
		renderer.setSize(width, height, false);
		renderer.setPixelRatio(1);
		renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
		renderer.toneMapping = THREE.NoToneMapping;

		const scene = new THREE.Scene();
		scene.add(new THREE.AmbientLight(0xffffff, 1.5));
		const keyLight = new THREE.DirectionalLight(0xffffff, 2);
		keyLight.position.set(-1, 2, 3);
		scene.add(keyLight);

		const atlasTexture = new THREE.Texture();
		atlasTexture.colorSpace = THREE.LinearSRGBColorSpace;
		atlasTexture.flipY = false;
		// The atlas RGB is already premultiplied; do not premultiply it again on upload.
		atlasTexture.premultiplyAlpha = false;
		atlasTexture.generateMipmaps = false;
		atlasTexture.minFilter = THREE.LinearFilter;
		atlasTexture.magFilter = THREE.LinearFilter;

		const initialFov = initialData.FOV || 120;
		const initialOriginY = initialData.ORIGIN_Y || 0.6;
		const camera = new THREE.PerspectiveCamera(initialFov, width / height, 1, 200000);
		camera.up.set(0, 1, 0);

		const cameraSubject = new DynamicObject({
			name: 'cameraSubject',
			frame: latestRef.current.cameraSubjectSprite,
			x: 0,
			yOffset: 0,
			y: 0,
			z: 1000,
			scale: 1,
			rotation: 0,
			semp: true,
			alpha: 0,
		});
		const world = new SimpleWorld(initialFov, initialOriginY, cameraSubject);

		raceSceneObjectRegistry.clear();

		threeRef.current = {
			renderer,
			scene,
			camera,
			world,
			cameraSubject,
			actors: [],
			actorMap: new Map(),
			animationState: null,
			atlasTexture,
			atlasMetaData: {},
			imgWidth: 5600,
			imgHeight: 5400,
			models: new Map(),
			modelStates: new Map(),
			terrain: null,
			terrainPosition: null,
			fogKey: '',
		};

		(async () => {
			try {
				const assets = await loadAtlasAssets();
				if (!isMounted) {
					safeContinueRender();
					return;
				}
				atlasTexture.image = assets.image;
				atlasTexture.needsUpdate = true;
				if (threeRef.current) {
					threeRef.current.atlasMetaData = assets.metaData;
					threeRef.current.imgWidth = assets.imgWidth;
					threeRef.current.imgHeight = assets.imgHeight;
				}
				atlasReadyRef.current = true;

				const result = runDataUpdateRef.current(
					latestRef.current.animationData,
					latestRef.current.cameraSubjectSprite
				);
				if (result) await result;
				if (!isMounted) {
					safeContinueRender();
					return;
				}

				isReadyRef.current = true;
				setIsReady(true);
				renderFrameRef.current();
				forceRepaint(nonce => nonce + 1);
				safeContinueRender();
			} catch (err) {
				const error = err instanceof Error ? err : new Error(String(err));
				console.error('Failed to initialize Three.js RaceScene:', error);
				if (isMounted) setInitializationError(error);
				safeContinueRender();
			}
		})();

		return () => {
			isMounted = false;
			isMountedRef.current = false;
			atlasReadyRef.current = false;
			isReadyRef.current = false;
			terrainRequestIdRef.current++;
			safeContinueRender();

			const current = threeRef.current;
			threeRef.current = null;
			raceSceneObjectRegistry.clear();
			resetTerrainHeightAt();

			current?.terrain?.dispose();
			if (current) {
				current.scene.clear();
				current.actors.forEach((act) => {
					act.geometry?.dispose();
					act.material?.dispose();
				});
				current.models.forEach(({ materials, animation }) => {
					animation?.mixer.stopAllAction();
					materials.forEach(({ material }) => material.dispose());
				});
				current.renderer.dispose();
				try {
					current.renderer.forceContextLoss();
				} catch (e) {
					// Ignore if already lost
				}
				current.atlasTexture.dispose();
			}
			if (canvas.parentElement) canvas.parentElement.removeChild(canvas);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [handle]);

	// Data updates: apply scene-graph changes incrementally without recreating the WebGL context,
	// clearing the canvas, or creating new delayRender handles. Runs before the render layout
	// effect below so synchronous updates paint in the exact same frame as the commit.
	useLayoutEffect(() => {
		if (!atlasReadyRef.current || !threeRef.current) return;
		const result = runDataUpdate(animationData, cameraSubjectSprite);
		if (result) {
			result.catch(err => console.error('Failed to apply RaceScene data update:', err));
		}
	}, [animationData, cameraSubjectSprite, fps]);

	// Keep renderer size and camera aspect in sync if composition dimensions change.
	useLayoutEffect(() => {
		const current = threeRef.current;
		if (!current) return;
		current.renderer.setSize(width, height, false);
		current.camera.aspect = width / height;
		current.camera.updateProjectionMatrix();
	}, [width, height]);

	// Render loop - updates every frame deterministically
	useLayoutEffect(() => {
		if (!isReady) return;
		renderFrameRef.current();
	});

	if (initializationError) throw initializationError;

	return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        position: 'absolute',
        top: 0,
        left: 0,
        overflow: 'hidden',
        background: animationData.background
          ? `center / cover no-repeat url("${staticFile(`backgrounds/${animationData.background}`)}")`
          : 'black',
      }}
    />
  );};
