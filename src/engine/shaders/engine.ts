// This file contains the default shader ABI, which is used to interface with the engine shader. It provides a way to set up the necessary data and resources for rendering objects in the scene, we keep it next to the shader code so that we can keep it in sync with the shader code.
import type { Mat4, Vec3, Vec4 } from "mv-redux";
import type { ShaderDataDefinitions } from "webgpu-utils";
import type { TextureReference } from "../renderer";
import type { StandardShaderAbiInput, StructView } from "./generic";
import { getViewSize, getBuff } from "./generic";

import type Light from "../primitives/light";
import type Material from "../prototypes/material";

import { makeStructuredView } from "webgpu-utils";

// The bind group index for the engine shader's bind group.
const BIND_GROUP = 0;

// Engine Types
// ============================
export type RendererData = {
  /** The ambient light in the scene. */
  sceneAmbient: Vec3;
  /** The position of the camera in the scene. */
  cameraPosition: Vec3;
  /** The view projection matrix of the camera. */
  viewProjection: Mat4;
};

/** The material struct we pass to the gpu. */
type GpuMaterial = {
  /** The ambient color of the material. */
  ambientColor: Vec4;
  /** The diffuse color of the material. */
  diffuseColor: Vec4;
  /** The specular color of the material. */
  specularColor: Vec4;
  /** How shiny the material is. */
  shininess: number;
  /** Weather or not the material has a texture. */
  hasTexture: number;
  /** Weather or not the material has a normal texture. */
  hasNormalTexture: number;
};

type GpuLightData = {
  /** The specific type of the light, modifies the behavior of the light */
  lightType: number;
  /** The range of the light (for point lights) */
  range: number;
  /** The intensity of the light (for point lights) */
  intensity: number;
  /** The ambient color of the light */
  ambientColor: Vec4;
  /** The diffuse color of the light */
  diffuseColor: Vec4;
  /** The specular color of the light */
  specularColor: Vec4;

  /** The position of the light in world space (for point lights) */
  position: Vec3;
  /** The direction of the light (for directional lights) */
  direction: Vec3;
};
type GpuLightBufferData = {
  count: number;
  lights: GpuLightData[];
};

// Engine Shader ABI
// ============================
/** The input for the engine shader ABI. */
export interface EngineShaderAbiInput {
  /** The textures to use for the engine shader. */
  textureStore: WeakMap<TextureReference, GPUTexture>;
  /** The lights in the scene. */
  lights: [Light, Vec3, Vec3][];
  /** The material to use for the engine shader. */
  material: Material;
  /** The renderer data to use for the engine shader. */
  renderer: RendererData;
  /** The object ID to use for the engine shader. */
  objectID: number;
  /** Weather or not the object has a tangent attribute. */
  hasTangent: boolean;
}

// Lazily cache these on first use
let dataCache:
  | {
      // Cache invalidation
      device: GPUDevice;
      // Our structured views
      rendererStructView: StructView<RendererData>;
      lightStructView: StructView<GpuLightBufferData>;
      materialStructView: StructView<GpuMaterial>;
      // Our samplers
      baseGpuSampler: GPUSampler;
      normalGpuSampler: GPUSampler;
      // Fallback texture
      fallbackTexture: GPUTexture;
    }
  | undefined = undefined;
const getCachedData = (device: GPUDevice, defs: ShaderDataDefinitions) => {
  // Reset the cache if the device has changed
  if (dataCache !== undefined && dataCache.device !== device)
    dataCache = undefined;
  // If we have a cache, return it
  if (dataCache !== undefined) return dataCache;

  // Create our structured views
  const rendererStructView = makeStructuredView(
    defs.uniforms.renderer,
  ) as StructView<RendererData>;
  const lightStructView = makeStructuredView(
    defs.storages.lightBuffer,
  ) as StructView<GpuLightBufferData>;
  const materialStructView = makeStructuredView(
    defs.uniforms.material,
  ) as StructView<GpuMaterial>;

  // Create our samplers
  const baseGpuSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
  });
  const normalGpuSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
  });

  // Create a fallback 1 by 1 texture
  const fallbackTexture = device.createTexture({
    size: {
      width: 1,
      height: 1,
    },
    format: "rgba8unorm",
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });

  // Store the data in the cache for future use
  dataCache = {
    // Cache invalidation
    device,
    // Our structured views
    rendererStructView,
    lightStructView,
    materialStructView,
    // Our samplers
    baseGpuSampler,
    normalGpuSampler,
    // Fallback texture
    fallbackTexture,
  };
  return dataCache;
};

/** The interface for the engine shader ABI. */
export default (
  { device, defs, layouts, pass }: StandardShaderAbiInput,
  {
    textureStore,
    lights,
    material,
    renderer,
    objectID,
    hasTangent,
  }: EngineShaderAbiInput,
) => {
  // Get the textures for the material (if they exist) from the texture store
  const baseTexture =
    material.Texture !== undefined
      ? textureStore.get(material.Texture)
      : undefined;
  if (baseTexture === undefined && material.Texture !== undefined) {
    throw new Error("Material texture not found in texture store.");
  }
  const normalTexture =
    material.NormalTexture !== undefined
      ? textureStore.get(material.NormalTexture)
      : undefined;
  if (normalTexture === undefined && material.NormalTexture !== undefined) {
    throw new Error("Material normal texture not found in texture store.");
  }

  // Get data from our cache
  const {
    // Structured views
    rendererStructView,
    lightStructView,
    materialStructView,
    // Samplers
    baseGpuSampler,
    normalGpuSampler,
    // Fallback texture
    fallbackTexture,
  } = getCachedData(device, defs);

  // Create our buffers
  const defaultUsage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
  const rendererStructBuffer = device.createBuffer({
    size: getViewSize(rendererStructView),
    usage: defaultUsage,
  });
  const lightStructBuffer = device.createBuffer({
    size: getViewSize(lightStructView),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const materialStructBuffer = device.createBuffer({
    size: getViewSize(materialStructView),
    usage: defaultUsage,
  });
  const objectIDBuffer = device.createBuffer({
    size: 4, // Size of a u32
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  // Create our texture for the material base texture
  const baseGpuTexture: GPUTexture =
    baseTexture !== undefined ? baseTexture : fallbackTexture;

  // Create our texture for the material normal texture
  const normalGpuTexture: GPUTexture =
    normalTexture !== undefined ? normalTexture : fallbackTexture;

  // Construct the actual bind group
  const bindings = [
    rendererStructBuffer,
    lightStructBuffer,
    materialStructBuffer,
    objectIDBuffer,
  ];
  const bindGroup = device.createBindGroup({
    layout: layouts[BIND_GROUP],
    entries: [
      // Pass our buffers
      ...bindings.map((b, i) => ({ binding: i, resource: { buffer: b } })),
      // Pass our sampler and texture
      { binding: bindings.length, resource: baseGpuTexture.createView() },
      { binding: bindings.length + 1, resource: baseGpuSampler },
      { binding: bindings.length + 2, resource: normalGpuTexture.createView() },
      { binding: bindings.length + 3, resource: normalGpuSampler },
    ],
  });

  // Set the renderer data in the structured view and write it to the GPU buffer
  rendererStructView.set({
    sceneAmbient: renderer.sceneAmbient,
    cameraPosition: renderer.cameraPosition,
    viewProjection: renderer.viewProjection,
  });
  device.queue.writeBuffer(
    rendererStructBuffer,
    0,
    getBuff(rendererStructView),
  );
  // Set the light data in the structured view and write it to the GPU buffer
  const gpuLights = lights
    .slice(0, lightStructView.views.lights.length)
    .map(([light, position, direction]): GpuLightData => ({
      lightType: light.Type,
      range: light.Range,
      intensity: light.Intensity,
      ambientColor: light.AmbientColor,
      diffuseColor: light.DiffuseColor,
      specularColor: light.SpecularColor,
      position: position,
      direction: direction,
    }));
  lightStructView.set({ count: gpuLights.length, lights: gpuLights });
  device.queue.writeBuffer(lightStructBuffer, 0, getBuff(lightStructView));
  // Set the material data in the structured view and write it to the GPU buffer
  materialStructView.set({
    ambientColor: material.AmbientColor,
    diffuseColor: material.DiffuseColor,
    specularColor: material.SpecularColor,
    shininess: material.Shininess,
    hasTexture: material.Texture !== undefined ? 1 : 0,
    hasNormalTexture:
      material.NormalTexture !== undefined && hasTangent ? 1 : 0,
  });
  device.queue.writeBuffer(
    materialStructBuffer,
    0,
    getBuff(materialStructView),
  );
  // Set the object ID in the buffer
  device.queue.writeBuffer(objectIDBuffer, 0, new Uint32Array([objectID]));

  // Bind the bind group to the render pass
  pass.setBindGroup(BIND_GROUP, bindGroup);
};
