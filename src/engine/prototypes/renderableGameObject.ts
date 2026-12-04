// NOTE: While this logic could be on gameObject separating it provides more flexibility.
import type { Vec3 } from "mv-redux";
import type {
  Arrays,
  ShaderDataDefinitions,
  BuffersAndAttributes,
} from "webgpu-utils";
import type { PassRendererContext, RendererContext } from "../renderer";
import type { Geometry } from "../geometry";
import Material from "./material";

import { normalMatrix, mult, vec3 } from "mv-redux";
import { EmptyGeometryError } from "../internal/errors";
import {
  makeShaderDataDefinitions,
  createBuffersAndAttributesFromArrays,
  makeBindGroupLayoutDescriptors,
} from "webgpu-utils";
import GameObject from "./gameObject";

import engineShaderAbi from "../shaders/engine";
import defaultShaderAbi from "../shaders/default";

import Shader from "../shaders/default.wesl?static";

const createDefaultTangents = (vertexCount: number): Float32Array => {
  const tangents = new Float32Array(vertexCount * 4);

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    tangents[vertex * 4] = 1;
    tangents[vertex * 4 + 3] = 1;
  }

  return tangents;
};

type ShaderCache = {
  shaderModule: GPUShaderModule;
  defs: ShaderDataDefinitions;
  // Cache checks
  device: GPUDevice;
};

// Memoized lazy shader and definition initialization, so we can share across objects
let shaderCache: ShaderCache | undefined = undefined;
const attributeCache: WeakMap<Geometry, [GPUDevice, BuffersAndAttributes]> =
  new WeakMap();
const getShaderModuleAndDefs = (
  device: GPUDevice,
  geometry: Geometry,
  vertexCount: number,
): { shaderCache: ShaderCache; attributes: BuffersAndAttributes } => {
  // Reset the cache if the device has changed
  if (shaderCache !== undefined && device !== shaderCache.device)
    shaderCache = undefined;
  // Initialize our shader if needed
  if (shaderCache === undefined) {
    // Compile our module and get our definitions
    const shaderModule = device.createShaderModule({ code: Shader });
    const defs = makeShaderDataDefinitions(Shader);
    shaderCache = { shaderModule, defs, device };
  }

  // Handle our attribute cache
  let attributes: [GPUDevice, BuffersAndAttributes] | undefined =
    attributeCache.get(geometry);
  if (attributes !== undefined && attributes[0] !== device)
    attributes = undefined;
  if (attributes === undefined) {
    // Construct our attribute layout from shader data definitions
    let attributeBuffers: Arrays = {
      positions: geometry.positions,
      normals: geometry.normals,
      tangents: {
        data: geometry.tangents ?? createDefaultTangents(vertexCount),
        numComponents: 4,
      },
      colors:
        geometry.colors !== undefined
          ? geometry.colors
          : new Float32Array(vertexCount * 4).fill(1),
      uvs:
        geometry.uvs !== undefined
          ? geometry.uvs
          : new Float32Array(vertexCount * 2),
    };
    if (geometry.indices !== undefined)
      attributeBuffers = { ...attributeBuffers, indices: geometry.indices };
    attributes = [
      device,
      createBuffersAndAttributesFromArrays(device, attributeBuffers),
    ];
    attributeCache.set(geometry, attributes);
  }

  return {
    attributes: attributes[1],
    shaderCache,
  };
};

type PipelineCache = {
  // The cache is keyed off the device, so we can reset it if the device changes.
  device: WeakRef<GPUDevice>;
  // The cached data itself
  pipeline: GPURenderPipeline;
  // The cached bind group layouts for the pipeline
  groupLayouts: GPUBindGroupLayout[];
};

/** A game object that can be rendered. */
class RenderableGameObject extends GameObject {
  public material: Material;
  private normalRenderPipelineCache?: PipelineCache = undefined;
  private transparentRenderPipelineCache?: PipelineCache = undefined;
  private pickingPipelineCache?: PipelineCache = undefined;
  private boundingBoxCache?: {
    geometry: WeakRef<Geometry>;
    min: Vec3;
    max: Vec3;
  } = undefined;
  /** Weather or not this element should be highlighted */
  public isHighlighted: boolean = false;

  constructor(position: Vec3, rotation: Vec3, scale: Vec3, material: Material) {
    super(position, rotation, scale);
    this.material = material;
  }
  // Abstract methods
  /**
   * Returns the geometry of the game object.
   * NOTE: This method must be implemented by subclasses to provide the geometry data for the object.
   *
   * @returns The geometry of the game object.
   *
   * @throws {EmptyGeometryError} If the geometry has no implementation.
   */
  protected getGeometry(): Geometry {
    // Sadly because we are using a prototype class we cannot abstract the method, so we just make it clear that this method must be implemented by subclasses.
    throw new EmptyGeometryError("Method not implemented.");
  }

  public getBoundingBox(): { min: Vec3; max: Vec3 } {
    // Check the cache
    if (
      this.boundingBoxCache !== undefined &&
      this.boundingBoxCache.geometry.deref() !== undefined
    ) {
      return { min: this.boundingBoxCache.min, max: this.boundingBoxCache.max };
    }

    // Compute the bounding box as the corners of the geometry's positions
    const geometry = this.getGeometry();
    const positions = geometry.positions;
    // If there are no positions, who cares if we cull or not, just return a zero sized bounding box
    if (positions.length === 0)
      return { min: vec3(0, 0, 0), max: vec3(0, 0, 0) };

    // Compute the min and max corners of the bounding box
    const min = vec3(positions[0], positions[1], positions[2]);
    const max = vec3(positions[0], positions[1], positions[2]);
    for (let i = 3; i < positions.length; i += 3) {
      // Extract the x, y, z components of the position (assumes positions is an array of triangles)
      const x = positions[i];
      const y = positions[i + 1];
      const z = positions[i + 2];

      // If a component is less than the current min, update the min. If it is greater than the current max, update the max.
      if (x < min.x) min.x = x;
      if (y < min.y) min.y = y;
      if (z < min.z) min.z = z;

      if (x > max.x) max.x = x;
      if (y > max.y) max.y = y;
      if (z > max.z) max.z = z;
    }

    // Cache the result
    this.boundingBoxCache = {
      // NOTE: WeakRef is used here to avoid hanging onto the geometry object, once it's no longer needed, it can be garbage collected.
      geometry: new WeakRef(geometry),
      min,
      max,
    };
    return { min, max };
  }

  // Internal rendering helpers
  protected drawVertices(
    attributes: BuffersAndAttributes,
    vertexCount: number,
    pass: GPURenderPassEncoder,
  ): void {
    // Bind the vertex shader attributes
    pass.setVertexBuffer(0, attributes.buffers[0]);
    pass.setVertexBuffer(1, attributes.buffers[1]);
    pass.setVertexBuffer(2, attributes.buffers[2]);
    pass.setVertexBuffer(3, attributes.buffers[3]);
    pass.setVertexBuffer(4, attributes.buffers[4]);

    // Draw geometry.
    if (
      attributes.indexBuffer !== undefined &&
      attributes.indexFormat !== undefined &&
      attributes.numElements !== undefined
    ) {
      // If we have an index buffer, use it to draw the geometry.
      pass.setIndexBuffer(attributes.indexBuffer, attributes.indexFormat);
      pass.drawIndexed(attributes.numElements);
    } else {
      // Otherwise draw the geometry using the vertex count.
      pass.draw(vertexCount);
    }
  }

  // Caches
  private buildRenderPipelineCache(
    transparent: boolean,
    shaderCache: ShaderCache,
    webgpu: RendererContext,
    attributes: BuffersAndAttributes,
  ): PipelineCache {
    // Construct our pipeline
    const fragmentDesc: GPUFragmentState = {
      module: shaderCache.shaderModule,
      // The entry point for the fragment shader in the shader code.
      entryPoint: "fragment_main",
      targets: [
        {
          format: webgpu.format,
          blend: transparent
            ? {
                color: {
                  srcFactor: "src-alpha",
                  dstFactor: "one-minus-src-alpha",
                  operation: "add",
                },
                alpha: {
                  srcFactor: "one",
                  dstFactor: "one-minus-src-alpha",
                  operation: "add",
                },
              }
            : undefined,
        } as const,
      ],
    };
    // Construct our pipeline
    const pipelineDesc = {
      vertex: {
        module: shaderCache.shaderModule,
        // The entry point for the vertex shader in the shader code.
        entryPoint: "vertex_main",
        // The parameters of the vertex shader, including the vertex buffer layouts.
        buffers: attributes.bufferLayouts,
      },
      fragment: fragmentDesc,
    };
    // Create the bind group layouts and pipeline layout
    const descriptors = makeBindGroupLayoutDescriptors(
      shaderCache.defs,
      pipelineDesc,
    );
    const groupLayouts = descriptors.map((desc) =>
      webgpu.device.createBindGroupLayout(desc),
    );
    const pipelineLayout = webgpu.device.createPipelineLayout({
      bindGroupLayouts: groupLayouts,
    });
    // Create the render pipeline
    const pipeline = webgpu.device.createRenderPipeline({
      layout: pipelineLayout,
      ...pipelineDesc,
      depthStencil: {
        format: "depth24plus",
        depthWriteEnabled: !transparent,
        depthCompare: "less",
      },
      primitive: {
        topology: "triangle-list",
        frontFace: "ccw",
        cullMode: "back",
      },
    });

    return { device: new WeakRef(webgpu.device), pipeline, groupLayouts };
  }
  private getNormalRenderPipelineCache(
    shaderCache: ShaderCache,
    webgpu: RendererContext,
    attributes: BuffersAndAttributes,
  ): PipelineCache {
    // Check if the render pipeline cache is valid for the current device, if not reset it
    if (
      this.normalRenderPipelineCache !== undefined &&
      this.normalRenderPipelineCache.device.deref() !== webgpu.device
    )
      this.normalRenderPipelineCache = undefined;

    // If we have a valid cache, return it
    if (this.normalRenderPipelineCache !== undefined)
      return this.normalRenderPipelineCache;

    // Otherwise, we need to create a new cache
    this.normalRenderPipelineCache = this.buildRenderPipelineCache(
      false,
      shaderCache,
      webgpu,
      attributes,
    );

    return this.normalRenderPipelineCache;
  }
  private getTransparentRenderPipelineCache(
    shaderCache: ShaderCache,
    webgpu: RendererContext,
    attributes: BuffersAndAttributes,
  ): PipelineCache {
    // Check if the render pipeline cache is valid for the current device, if not reset it
    if (
      this.transparentRenderPipelineCache !== undefined &&
      this.transparentRenderPipelineCache.device.deref() !== webgpu.device
    )
      this.transparentRenderPipelineCache = undefined;

    // If we have a valid cache, return it
    if (this.transparentRenderPipelineCache !== undefined)
      return this.transparentRenderPipelineCache;

    // Otherwise, we need to create a new cache, but only if the material is transparent
    this.transparentRenderPipelineCache = this.buildRenderPipelineCache(
      true,
      shaderCache,
      webgpu,
      attributes,
    );

    return this.transparentRenderPipelineCache;
  }

  // Passes

  /**
   * Renders the game object, using the default shader.
   *
   * NOTE: If you want to use a custom shader, you should override this method in a subclass.
   *
   * @param passRenderContext - The context for the current render pass
   */
  public render({
    webgpu,
    pass,
    viewProjectionMatrix,
    cameraPosition,
    modelMatrix,
    sceneAmbient,
    lights,
    textureStore,
  }: PassRendererContext): void {
    // Get the geometry
    const geometry = this.getGeometry();
    const vertexCount = geometry.positions.length / 3;

    // Compile the shader and get our definitions
    const { shaderCache, attributes } = getShaderModuleAndDefs(
      webgpu.device,
      geometry,
      vertexCount,
    );

    // Check if we have a cached render pipeline
    let pipelineCache: PipelineCache | undefined = undefined;
    if (this.material.AlphaMode === "BLEND") {
      // We need different caches for transparent objects
      pipelineCache = this.getTransparentRenderPipelineCache(
        shaderCache,
        webgpu,
        attributes,
      );
    } else {
      pipelineCache = this.getNormalRenderPipelineCache(
        shaderCache,
        webgpu,
        attributes,
      );
    }
    const { pipeline, groupLayouts } = pipelineCache;

    // Record the draw commands.
    pass.setPipeline(pipeline);

    // Pass the data to the GPU using our shader ABIs.
    const baseShaderAbiInput = {
      device: webgpu.device,
      defs: shaderCache.defs,
      layouts: groupLayouts,
      pass,
    };
    engineShaderAbi(baseShaderAbiInput, {
      textureStore,
      lights,
      material: this.material,
      renderer: {
        sceneAmbient: sceneAmbient,
        cameraPosition: cameraPosition,
        viewProjection: viewProjectionMatrix,
      },
      objectID: 0, // We don't care about the id's in the main rendering pass
      hasTangent: geometry.tangents !== undefined,
    });

    defaultShaderAbi(baseShaderAbiInput, {
      modelMatrix: modelMatrix,
      normalMatrix: normalMatrix(modelMatrix, true),
      isHighlighted: this.isHighlighted ? 1 : 0, // Pass the highlight state to the shader
    });

    // Draw the vertices using the helper function
    this.drawVertices(attributes, vertexCount, pass);
  }

  /**
   * Renders the game object to the picking buffer, using the default shader.
   *
   * NOTE: If you want to use a custom shader, you should override this method in a subclass.
   * NOTE: You must respect all of our conventions
   *
   * @param passRenderContext - The context for the current render pass
   * @param objectID - The unique ID of the object to render for picking (0 is reserved for "no object")
   */
  public pickingPass(
    {
      webgpu,
      pass,
      viewProjectionMatrix,
      cameraPosition,
      modelMatrix,
      sceneAmbient,
      lights,
      textureStore,
    }: PassRendererContext,
    objectID: number,
  ): void {
    // Get the geometry
    const geometry = this.getGeometry();
    const vertexCount = geometry.positions.length / 3;

    // Compile the shader and get our definitions
    const { shaderCache, attributes } = getShaderModuleAndDefs(
      webgpu.device,
      geometry,
      vertexCount,
    );

    // Check if the picking pipeline cache is valid for the current device, if not reset it
    if (
      this.pickingPipelineCache !== undefined &&
      this.pickingPipelineCache.device.deref() !== webgpu.device
    )
      this.pickingPipelineCache = undefined;

    // Check if we have a cached picking pipeline
    if (this.pickingPipelineCache === undefined) {
      // Construct our pipeline
      const pipelineDesc = {
        vertex: {
          module: shaderCache.shaderModule,
          // The entry point for the vertex shader in the shader code.
          entryPoint: "vertex_main",
          // The parameters of the vertex shader, including the vertex buffer layouts.
          buffers: attributes.bufferLayouts,
        },
        fragment: {
          module: shaderCache.shaderModule,
          // The entry point for the fragment shader in the shader code.
          entryPoint: "fragment_main_picking",
          targets: [{ format: "r32uint" as const }],
        },
      };
      // Create the bind group layouts and pipeline layout
      const descriptors = makeBindGroupLayoutDescriptors(
        shaderCache.defs,
        pipelineDesc,
      );
      const groupLayouts = descriptors.map((desc) =>
        webgpu.device.createBindGroupLayout(desc),
      );
      const pipelineLayout = webgpu.device.createPipelineLayout({
        bindGroupLayouts: groupLayouts,
      });
      // Create the render pipeline
      const pipeline = webgpu.device.createRenderPipeline({
        layout: pipelineLayout,
        ...pipelineDesc,
        depthStencil: {
          format: "depth24plus",
          depthWriteEnabled: true,
          depthCompare: "less",
        },
        primitive: {
          topology: "triangle-list",
          frontFace: "ccw",
          cullMode: "back",
        },
      });

      this.pickingPipelineCache = {
        device: new WeakRef(webgpu.device),
        pipeline,
        groupLayouts,
      };
    }
    const { pipeline, groupLayouts } = this.pickingPipelineCache;

    // Record the draw commands.
    pass.setPipeline(pipeline);

    // Pass the data to the GPU using our shader ABIs.
    const baseShaderAbiInput = {
      device: webgpu.device,
      defs: shaderCache.defs,
      layouts: groupLayouts,
      pass,
    };
    engineShaderAbi(baseShaderAbiInput, {
      textureStore,
      lights,
      material: this.material,
      renderer: {
        sceneAmbient: sceneAmbient,
        cameraPosition: cameraPosition,
        viewProjection: viewProjectionMatrix,
      },
      objectID,
      hasTangent: geometry.tangents !== undefined,
    });

    defaultShaderAbi(baseShaderAbiInput, {
      modelMatrix: modelMatrix,
      normalMatrix: normalMatrix(modelMatrix, true),
      isHighlighted: 0, // We don't care about highlighting in the picking pass
    });

    // Draw the vertices using the helper function
    this.drawVertices(attributes, vertexCount, pass);
  }
}

export default RenderableGameObject;
