import { type Vec3, type Mat4, vec3, mult, mat4, inverse } from "mv-redux";
import { createTextureFromImage } from "webgpu-utils";
import { WebGpuUnavailableError } from "./internal/errors";
import type GameObject from "./prototypes/gameObject";
import RenderableGameObject from "./prototypes/renderableGameObject";
import Camera from "./primitives/camera";

import Light from "./primitives/light";

/** The context for the renderer. */
export type RendererContext = {
  /** The WebGPU canvas context. */
  context: GPUCanvasContext;
  /** The WebGPU device. */
  device: GPUDevice;
  /** The WebGPU texture format. */
  format: GPUTextureFormat;
  /** The shared WebGPU depth texture. */
  depthTexture: GPUTexture;
  /** The shared WebGPU picking texture. */
  pickingTexture: GPUTexture;
};

/** The context for a render pass. */
export type PassRendererContext = {
  /** The main renderer context. */
  webgpu: RendererContext;
  /** The current render pass encoder. */
  pass: GPURenderPassEncoder;
  /** The view-projection matrix for the current render pass. */
  viewProjectionMatrix: Mat4;
  /** The position of the camera in the scene. */
  cameraPosition: Vec3;
  /** World matrix for the current render pass. */
  worldMatrix: Mat4;
  /** Model matrix for the current render pass. */
  modelMatrix: Mat4;
  /** The ambient light color for the current render pass. */
  sceneAmbient: Vec3;
  /** The light buffer for the current render pass. */
  lights: [Light, Vec3, Vec3][];
  /** The texture store for the current render pass. */
  textureStore: WeakMap<TextureReference, GPUTexture>;
};
/** The internal context for the renderer. */
type InternalRendererContext =
  // Lock based on initialization state
  { initialized: false } | { initialized: true; context: RendererContext };

/** A custom event for engine updates. */
export class RendererUpdateEvent extends Event {
  /** The deltaTime between the last update and the current update. */
  public readonly deltaTime: number;
  /** The timestamp of the current update. */
  public readonly timeStamp: number;
  constructor(deltaTime: number, timeStamp: number) {
    super("engineUpdate");
    this.deltaTime = deltaTime;
    this.timeStamp = timeStamp;
  }
}
/** A custom event for engine test points. */
export class RendererTestEvent extends Event {
  /** `true` if this is the start of the test, `false` if it's the end. */
  public readonly isStart: boolean;
  constructor(isStart: boolean) {
    super("engineTest");
    this.isStart = isStart;
  }
}

export type TextureReference = Symbol;

/** The type for an item in the object buffer. */
type ObjectBufferItem = {
  id: number;
  pickId: number;
  obj: RenderableGameObject;
  worldMatrix: Mat4;
  modelMatrix: Mat4;
  distanceSquared: number;
};
/** Rendering data cache. */
type RenderingDataCache = {
  /** The camera position in world space */
  cameraPosition: Vec3;
  /** The camera view-projection matrix. */
  viewProjectionMatrix: Mat4;
  /** The light buffer, and world positions and rotations. */
  lightBuffer: [Light, Vec3, Vec3][];
  /** The object buffer. */
  objectBuffer: ObjectBufferItem[];
  /** The map of pickable items */
  pickBuffer: Map<number, GameObject>;
};

const CLIP_PLANES = [
  [1, 0, 0, 1], // left:   x + w >= 0
  [-1, 0, 0, 1], // right:  w - x >= 0
  [0, 1, 0, 1], // bottom: y + w >= 0
  [0, -1, 0, 1], // top:    w - y >= 0
  [0, 0, 1, 0], // near:   z >= 0
  [0, 0, -1, 1], // far:    w - z >= 0
] as const;

/**
 * The main WebGPU renderer class.
 *
 * This is the main controller / orchestrator of our rendering.
 */
class Renderer extends EventTarget {
  /** The context for the renderer. */
  private context: InternalRendererContext = { initialized: false };
  /** The canvas element to render to. */
  private canvas: HTMLCanvasElement;
  /** The camera we are rendering from. */
  private camera: Camera | undefined = undefined;
  /** The world we are rendering. */
  private scene: GameObject | null = null;
  /** The last timestamp we rendered at. */
  private lastTimeStamp: number = 0;
  /** The sky color for the renderer. */
  private skyColor: Vec3;
  /** The ambient light color for the renderer. */
  private ambientLightColor: Vec3;
  /** A global store for all textures. */
  private textureStore: WeakMap<TextureReference, GPUTexture> = new WeakMap();
  /** The resize observer for the canvas. */
  private resizeObserver: ResizeObserver | null = null;
  /** A cache of rendering data for picking. */
  private pickingCache: RenderingDataCache | undefined = undefined;

  constructor(
    canvas: HTMLCanvasElement,
    skyColor: Vec3 = vec3(0.5, 0.7, 1.0),
    ambientLightColor: Vec3 = vec3(0.15, 0.15, 0.15),
  ) {
    super();
    // Check if WebGPU is available in the browser.
    if (!navigator.gpu)
      throw new WebGpuUnavailableError(
        "WebGPU is not supported in this browser.",
      );

    // Store our canvas element for later use.
    this.canvas = canvas;
    // Store our sky color for later use.
    this.skyColor = skyColor;
    // Store our ambient light color for later use.
    this.ambientLightColor = ambientLightColor;
    // Initialize the texture store for later use.
    this.textureStore = new Map();

    this.resizeObserver = new ResizeObserver(this.resize.bind(this));
    this.resizeObserver.observe(this.canvas);
    this.resize();
  }

  /**
   * Initialize the renderer.
   * NOTE: This method should be called after the renderer is created.
   */
  public async initialize(): Promise<void> {
    // If the renderer is already initialized, we don't need to do anything.
    if (this.context.initialized) return;

    // Get the WebGPU device adapter
    const adapter: GPUAdapter | null = await navigator.gpu.requestAdapter();
    if (adapter === null)
      throw new WebGpuUnavailableError("No WebGPU adapter available.");
    const device: GPUDevice = await adapter.requestDevice();
    device.addEventListener("uncapturederror", (event) =>
      console.error("Uncaptured WebGPU error:", event.error),
    );

    // Setup our canvas and configure it for WebGPU rendering.
    const context: GPUCanvasContext = this.canvas.getContext(
      "webgpu",
    ) as GPUCanvasContext;
    const format: GPUTextureFormat = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    // Construct our depth texture
    const depthTexture = device.createTexture({
      size: {
        width: this.canvas.width,
        height: this.canvas.height,
      },
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });

    // Construct our picking texture
    const pickingTexture = device.createTexture({
      size: {
        width: this.canvas.width,
        height: this.canvas.height,
      },
      format: "r32uint",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });

    // Store our rendering context for later use.
    this.context = {
      initialized: true,
      context: {
        context,
        device,
        format,
        depthTexture,
        pickingTexture,
      },
    };

    // Begin our render loop
    this.update(0);
  }

  /** Handles canvas resizing. */
  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * dpr));

    if (this.canvas.width === width && this.canvas.height === height) {
      return;
    }

    this.canvas.width = width;
    this.canvas.height = height;

    if (this.context.initialized) {
      const rendererContext = this.context.context;
      const oldDepthTexture = rendererContext.depthTexture;
      const oldPickingTexture = rendererContext.pickingTexture;

      rendererContext.depthTexture = rendererContext.device.createTexture({
        size: { width, height },
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });

      rendererContext.pickingTexture = rendererContext.device.createTexture({
        size: { width, height },
        format: "r32uint",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });

      oldDepthTexture.destroy();
      oldPickingTexture.destroy();
    }

    if (this.camera !== undefined && this.camera.autoResize) {
      this.camera.setAspectRatio(width / height);
    }
  }

  /** The main update loop for the renderer. */
  private update(timeStamp: number): void {
    // Emit the event for the start of the frame
    this.dispatchEvent(new RendererTestEvent(true));
    // Compute the delta time since the last update
    const deltaTime =
      this.lastTimeStamp === 0 ? 0 : (timeStamp - this.lastTimeStamp) / 1000;
    this.lastTimeStamp = timeStamp;
    // Emit an update event so the world can update all the objects in the scene.
    this.dispatchEvent(new RendererUpdateEvent(deltaTime, timeStamp));
    // Render the world
    if (this.scene !== null) this.render(this.scene);
    // Emit a test event to signal the end of the update
    this.dispatchEvent(new RendererTestEvent(false));
    // Request the next frame to be rendered.
    window.requestAnimationFrame(this.update.bind(this));
  }

  // Reference: https://ktstephano.github.io/rendering/stratusgfx/aabbs
  private isAABBInFrustum(
    { modelMatrix, obj }: ObjectBufferItem,
    viewProjectionMatrix: Mat4,
  ): boolean {
    // NOTE: We don't use the exact test from the reference because we want a slighty faster radius test that is more conservative (i.e. it will cull less objects, but it will be faster).
    const { min, max } = obj.getBoundingBox();
    // Converts the bounding box from world space to clip space
    const modelViewProjectionMatrix = mult(viewProjectionMatrix, modelMatrix);

    // Compute the center and extents of the bounding box in world space
    const centerX = (min.x + max.x) * 0.5;
    const centerY = (min.y + max.y) * 0.5;
    const centerZ = (min.z + max.z) * 0.5;
    const extentX = (max.x - min.x) * 0.5;
    const extentY = (max.y - min.y) * 0.5;
    const extentZ = (max.z - min.z) * 0.5;

    // Check if the bounding box is outside the camera's frustum by testing against the clip-space planes
    for (const [planeX, planeY, planeZ, planeW] of CLIP_PLANES) {
      // Transform the plane from clip space to world space using the model-view-projection matrix
      const localPlaneX =
        planeX * modelViewProjectionMatrix[0][0] +
        planeY * modelViewProjectionMatrix[0][1] +
        planeZ * modelViewProjectionMatrix[0][2] +
        planeW * modelViewProjectionMatrix[0][3];
      const localPlaneY =
        planeX * modelViewProjectionMatrix[1][0] +
        planeY * modelViewProjectionMatrix[1][1] +
        planeZ * modelViewProjectionMatrix[1][2] +
        planeW * modelViewProjectionMatrix[1][3];
      const localPlaneZ =
        planeX * modelViewProjectionMatrix[2][0] +
        planeY * modelViewProjectionMatrix[2][1] +
        planeZ * modelViewProjectionMatrix[2][2] +
        planeW * modelViewProjectionMatrix[2][3];
      const localPlaneW =
        planeX * modelViewProjectionMatrix[3][0] +
        planeY * modelViewProjectionMatrix[3][1] +
        planeZ * modelViewProjectionMatrix[3][2] +
        planeW * modelViewProjectionMatrix[3][3];

      // Compute the distance from the center of the bounding box to the plane and the projected radius of the bounding box onto the plane normal
      const centerDistance =
        localPlaneX * centerX +
        localPlaneY * centerY +
        localPlaneZ * centerZ +
        localPlaneW;

      // Compute the projected radius of the bounding box onto the plane normal using the extents of the bounding box
      const projectedRadius =
        Math.abs(localPlaneX) * extentX +
        Math.abs(localPlaneY) * extentY +
        Math.abs(localPlaneZ) * extentZ;

      // If the center distance plus the projected radius is less than zero, the bounding box is outside the frustum and we can cull it
      if (centerDistance + projectedRadius < 0) return false;
    }

    // If we reach this point, the bounding box is inside the frustum and we should render it
    return true;
  }

  /** Internal Rendering Helper to convert the scene into a render queue. */
  private collectRenderQueue(
    scene: GameObject,
    camera: Camera,
  ): RenderingDataCache {
    // Traverse the scene collecting the items
    // NOTE: We use an iterative work queue approach here to collect scene objects before rendering.
    // This allows us to do a lot, such as numbering objects, and finding the camera position in world space.
    let cameraPosition: Vec3 = camera.position;
    let cameraWorldMatrix: Mat4 = camera.getModelMatrix();
    const lightBuffer: [Light, Vec3, Vec3][] = [];
    const objectBuffer: ObjectBufferItem[] = [];
    const pickBuffer: Map<number, GameObject> = new Map();

    const workQueue: {
      pickId: number | undefined;
      obj: GameObject;
      worldMatrix: Mat4;
      shouldRender: boolean;
    }[] = [
      {
        pickId: undefined,
        obj: scene,
        worldMatrix: mat4(),
        shouldRender: true,
      },
    ];
    let objectIDCounter = 1; // Starts at 1 because 0 is reserved for "no object" in the picking pass
    while (workQueue.length > 0) {
      // Pull the item off the work queue and compute its world matrix
      const {
        pickId: inheritedPickId,
        obj,
        worldMatrix,
        shouldRender: parentShouldRender,
      } = workQueue.pop()!;
      const modelMatrix = obj.getModelMatrix();
      const childWorldMatrix = mult(worldMatrix, modelMatrix);

      // If the object is a camera, we extract the camera position for later use.
      if (obj instanceof Camera && obj === this.camera) {
        // NOTE: We need the position in world space, so we extract it from the world matrix.
        cameraPosition = vec3(
          childWorldMatrix[3][0],
          childWorldMatrix[3][1],
          childWorldMatrix[3][2],
        );
        cameraWorldMatrix = childWorldMatrix;
      }
      // If the object is a light, store the light data for later use
      if (obj instanceof Light) {
        const direction = vec3(
          -childWorldMatrix[2][0],
          -childWorldMatrix[2][1],
          -childWorldMatrix[2][2],
        );
        lightBuffer.push([
          obj,
          // Extract the position and direction from the world matrix
          vec3(
            childWorldMatrix[3][0],
            childWorldMatrix[3][1],
            childWorldMatrix[3][2],
          ),
          direction,
        ]);
      }
      const shouldRender = parentShouldRender && obj.shouldRender(this);

      // If the object is render add it to the render queue
      const currentId = ++objectIDCounter;
      const currentPickId = obj.isPickable ? currentId : inheritedPickId;
      if (obj.isPickable) pickBuffer.set(currentId, obj);

      if (obj instanceof RenderableGameObject && shouldRender) {
        const renderPickId = currentPickId ?? currentId;

        // Preserve hits on non-pickable renderables when there is no pickable ancestor.
        if (currentPickId === undefined) pickBuffer.set(currentId, obj);

        objectBuffer.push({
          id: currentId,
          pickId: renderPickId,
          obj,
          worldMatrix,
          modelMatrix: childWorldMatrix,
          distanceSquared: 0, // Will be computed later
        });
      }

      // Add the object's children to the work queue
      for (const child of obj.children) {
        workQueue.push({
          pickId: currentPickId,
          obj: child,
          worldMatrix: childWorldMatrix,
          shouldRender,
        });
      }
    }

    // Compute the camera's view and projection matrices in world space
    const viewMatrix: Mat4 = inverse(cameraWorldMatrix);
    const projectionMatrix: Mat4 = camera.getProjectionMatrix();
    const viewProjectionMatrix: Mat4 = mult(projectionMatrix, viewMatrix);

    // Cull Objects that are outside the camera's frustum (for performance)
    const sortedObjects = objectBuffer.filter((item) =>
      this.isAABBInFrustum(item, viewProjectionMatrix),
    );

    // Compute the distance from the camera for each object in the render queue and sort them by distance (for transparency rendering)
    for (const item of sortedObjects) {
      const x = item.modelMatrix[3][0] - cameraPosition.x;
      const y = item.modelMatrix[3][1] - cameraPosition.y;
      const z = item.modelMatrix[3][2] - cameraPosition.z;
      item.distanceSquared = x * x + y * y + z * z;
      // NOTE: We could consider only rendering objects within a certain distance from the camera, but for now we will render all objects in the frustum.
    }

    // Sort the objects by distance from the camera, with transparent objects rendered last
    sortedObjects.sort((a, b) => {
      const aTransparent = a.obj.material.AlphaMode === "BLEND";
      const bTransparent = b.obj.material.AlphaMode === "BLEND";

      if (aTransparent !== bTransparent) return aTransparent ? 1 : -1;
      return aTransparent
        ? b.distanceSquared - a.distanceSquared
        : a.distanceSquared - b.distanceSquared;
    });

    // Return our collected data for rendering
    return {
      cameraPosition,
      viewProjectionMatrix,
      lightBuffer,
      objectBuffer: sortedObjects,
      pickBuffer,
    };
  }

  /** Renders the given scene. */
  private render(scene: GameObject): void {
    if (!this.context.initialized)
      throw new Error("Renderer is not initialized.");
    if (this.camera === undefined)
      throw new Error("No camera set for the renderer.");
    const context = this.context.context;

    // Collect the rendering data from the scene
    const renderingData = this.collectRenderQueue(scene, this.camera);
    this.pickingCache = renderingData; // Cache the render queue for picking
    const { cameraPosition, viewProjectionMatrix, lightBuffer, objectBuffer } =
      renderingData;

    // Create the command encoder.
    const encoder = context.device.createCommandEncoder();
    // Begin the render pass.
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.context.getCurrentTexture().createView(),
          // The clear color for the render pass (sky color)
          clearValue: {
            r: this.skyColor.x,
            g: this.skyColor.y,
            b: this.skyColor.z,
            a: 1,
          },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: context.depthTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
    });

    // Render the objects in the render queue
    for (const { obj, worldMatrix, modelMatrix } of objectBuffer) {
      obj.render({
        webgpu: context,
        pass,
        viewProjectionMatrix,
        cameraPosition,
        worldMatrix,
        modelMatrix,
        sceneAmbient: this.ambientLightColor,
        lights: lightBuffer,
        textureStore: this.textureStore,
      });
    }

    // End the render pass and submit the commands to the GPU.
    pass.end();
    // Submit the commands to the GPU.
    context.device.queue.submit([encoder.finish()]);
  }

  private pickingPass(
    context: RendererContext,
    readBuffer: GPUBuffer,
    snapshot: RenderingDataCache,
    x: number,
    y: number,
  ): void {
    const { cameraPosition, viewProjectionMatrix } = snapshot;
    // Create the command encoder.
    const encoder = context.device.createCommandEncoder();
    // Begin the render pass.
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.pickingTexture.createView(),
          // The background color for the picking pass (transparent)
          clearValue: {
            r: 0,
            g: 0,
            b: 0,
            a: 0,
          },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: context.depthTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
    });

    // Render the objects in the render queue
    for (let i = 0; i < snapshot.objectBuffer.length; i++) {
      const { pickId, obj, worldMatrix, modelMatrix } =
        snapshot.objectBuffer[i];
      obj.pickingPass(
        {
          webgpu: context,
          pass,
          viewProjectionMatrix,
          cameraPosition,
          worldMatrix,
          modelMatrix,
          sceneAmbient: this.ambientLightColor,
          lights: [],
          textureStore: this.textureStore,
        },
        pickId, // Object IDs start at 1, 0 is reserved for "no object"
      );
    }

    // End the render pass and submit the commands to the GPU.
    pass.end();

    // Copy the picking texture to the read buffer
    encoder.copyTextureToBuffer(
      { texture: context.pickingTexture, origin: { x, y, z: 0 } },
      { buffer: readBuffer },
      { width: 1, height: 1, depthOrArrayLayers: 1 },
    );
    // Submit the commands to the GPU.
    context.device.queue.submit([encoder.finish()]);
  }

  // Public api
  /** Performs a picking operation on the current frame. */
  public async pick(
    clientX: number,
    clientY: number,
  ): Promise<GameObject | null> {
    if (!this.context.initialized || this.pickingCache === undefined)
      return null;

    // Compute the pixel coordinates from the client coordinates
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = Math.floor(
      ((clientX - rect.left) * this.canvas.width) / rect.width,
    );
    const y = Math.floor(
      ((clientY - rect.top) * this.canvas.height) / rect.height,
    );
    if (x < 0 || x >= this.canvas.width || y < 0 || y >= this.canvas.height)
      return null;

    // If we don't have a picking cache we can't perform picking
    if (this.pickingCache === undefined) return null;
    const snapshot = this.pickingCache;
    const { device } = this.context.context;

    // Create a buffer to render the picking pass into, and then copy the texel at (x, y) into a read buffer.
    const readBuffer = device.createBuffer({
      size: 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    // Submit the encoder containing the pick pass and copyTextureToBuffer here.
    try {
      // Render the picking pass
      this.pickingPass(this.context.context, readBuffer, snapshot, x, y);

      // Map the read buffer and read the object ID from it
      await readBuffer.mapAsync(GPUMapMode.READ);
      const id = new Uint32Array(readBuffer.getMappedRange())[0];
      if (id === 0) return null; // If the ID is 0, there is no object at this pixel
      // Check the picking map for the object with this ID and return it, or null if it doesn't exist
      return snapshot.pickBuffer.get(id) ?? null;
    } finally {
      // Unmap and destroy the read buffer to free up resources
      if (readBuffer.mapState === "mapped") readBuffer.unmap();
      readBuffer.destroy();
    }
  }

  /** Gets the camera the renderer is rendering from. */
  public getCamera(): Camera | undefined {
    return this.camera;
  }
  /** Sets the camera the renderer will render from. */
  public setCamera(camera: Camera): void {
    this.camera = camera;
    if (this.camera !== undefined && this.camera.autoResize) {
      this.camera.setAspectRatio(this.canvas.width / this.canvas.height);
    }
    this.pickingCache = undefined; // Clear the picking cache when the camera changes
  }
  /** Sets the scene to render. */
  public setScene(scene: GameObject): void {
    this.scene = scene;
  }
  /** Loads a texture from an image file. */
  public async loadTexture(path: string): Promise<TextureReference> {
    if (!this.context.initialized)
      throw new Error("Renderer is not initialized.");
    const context = this.context.context;

    // Load the texture from the image file and create a GPU texture
    const texture = await createTextureFromImage(context.device, path, {
      mips: true,
    });
    // Create a unique reference for the texture and store it in the cache
    const textureRef: TextureReference = Symbol("texture");
    this.textureStore.set(textureRef, texture);

    return textureRef;
  }

  public async loadImageBitmap(bitmap: ImageBitmap): Promise<TextureReference> {
    if (!this.context.initialized)
      throw new Error("Renderer is not initialized.");
    const context = this.context.context;

    // Create a GPU texture from the pixels
    const texture = context.device.createTexture({
      size: [bitmap.width, bitmap.height, 1],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    // Copy the pixels to the GPU texture
    context.device.queue.copyExternalImageToTexture(
      { source: bitmap },
      { texture },
      [bitmap.width, bitmap.height],
    );
    // Create a unique reference for the texture and store it in the cache
    const textureRef: TextureReference = Symbol("texture");
    this.textureStore.set(textureRef, texture);

    return textureRef;
  }
}

export default Renderer;
