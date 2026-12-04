// This module implements a GLTF based renderable object
import type { Mat4, Vec3, Vec4 } from "mv-redux";
import type { Geometry } from "../geometry";
import {
  WebIO,
  type Material as GltfMaterial,
  type Node,
  type Primitive,
} from "@gltf-transform/core";
import { vec4, vec3, mat4, mult } from "mv-redux";
import Renderer from "../renderer";
import Material from "../prototypes/material";
import GameObject from "../prototypes/gameObject";
import RenderableGameObject from "../prototypes/renderableGameObject";

/** A node in a gltf element */
class GltfNode extends GameObject {
  public name: string;
  /** The precomputed transformation matrix for the node. */
  private readonly gltfMatrix: Mat4;

  constructor(node: Node) {
    super(vec3(0, 0, 0), vec3(0, 0, 0), vec3(1, 1, 1));
    this.name = node.getName() || "GLTFNode";
    /** Convert the GLTF matrix to a Mat4 */
    this.gltfMatrix = mat4(...node.getMatrix());
  }

  public override getModelMatrix(): Mat4 {
    return mult(super.getModelMatrix(), this.gltfMatrix);
  }
}

/** Converts a GLTF material to an engine material */
const convertGltfMaterialToEngineMaterial = async (
  renderer: Renderer,
  gltfMaterial: GltfMaterial | null,
  baseColor?: Vec4,
): Promise<Material> => {
  const fallbackMaterial = new Material(
    baseColor || vec4(1, 1, 1, 1),
    vec4(1, 1, 1, 1),
    vec4(1, 1, 1, 1),
    16,
  );
  if (gltfMaterial === null) return fallbackMaterial;
  // NOTE: We fall back to white if the material is null, since we don't have a material to use
  const color = baseColor || gltfMaterial.getBaseColorFactor();
  // Load the base texture
  const baseTexture = gltfMaterial.getBaseColorTexture();
  let textureReference: Symbol | undefined = undefined;
  if (baseTexture !== null) {
    const pixelData = baseTexture.getImage();
    if (pixelData !== null) {
      const blob = new Blob([pixelData], { type: baseTexture.getMimeType() });
      const bitmap = await createImageBitmap(blob);
      textureReference = await renderer.loadImageBitmap(bitmap);
    }
  }
  // Load the normal texture
  const normalTexture = gltfMaterial.getNormalTexture();
  let normalTextureReference: Symbol | undefined = undefined;
  if (normalTexture !== null) {
    const pixelData = normalTexture.getImage();
    if (pixelData !== null) {
      const blob = new Blob([pixelData], { type: normalTexture.getMimeType() });
      const bitmap = await createImageBitmap(blob);
      normalTextureReference = await renderer.loadImageBitmap(bitmap);
    }
  }

  return new Material(
    vec4(...color),
    vec4(...color),
    vec4(1, 1, 1, 1),
    32,
    textureReference,
    normalTextureReference,
    gltfMaterial.getAlphaMode(),
  );
};

/** Converts a GLTF primitive to an engine geometry */
const convertGltfGeometryToEngineGeometry = (
  gltfPrimitive: Primitive,
): Geometry => {
  // Extract the geometry attributes
  const position = gltfPrimitive.getAttribute("POSITION");
  const normal = gltfPrimitive.getAttribute("NORMAL");
  const tangent = gltfPrimitive.getAttribute("TANGENT");
  const index = gltfPrimitive.getIndices();
  const uv = gltfPrimitive.getAttribute("TEXCOORD_0");
  const color = gltfPrimitive.getAttribute("COLOR_0");

  // Validate it's a model we can load
  if (gltfPrimitive.getMode() !== 4)
    throw new Error("Only triangle primitives are supported");
  if (!position) throw new Error("Primitive is missing POSITION");
  if (!normal) throw new Error("Primitive is missing NORMAL");
  // Extract the underlying array buffers
  const positions = position.getArray();
  const normals = normal.getArray();
  const tangents = tangent?.getArray() ?? undefined;
  const indexData = index?.getArray();
  const uvs = uv?.getArray();
  const colorData = color?.getArray();

  // Validate the underlying data type of the position attribute
  if (!(positions instanceof Float32Array))
    throw new Error("POSITION must use FLOAT components");
  if (!(normals instanceof Float32Array))
    throw new Error("NORMAL must use FLOAT components");
  if (tangents !== undefined && !(tangents instanceof Float32Array))
    throw new Error("TANGENT must use FLOAT components");
  if (uvs && !(uvs instanceof Float32Array))
    throw new Error("TEXCOORD_0 must use FLOAT components");
  if (colorData && !(colorData instanceof Float32Array))
    throw new Error("COLOR_0 must use FLOAT components");

  // Extract the color information
  let colors: Float32Array | undefined;
  if (colorData) {
    if (color!.getType() === "VEC3") {
      colors = new Float32Array(colorData);
    } else if (color!.getType() === "VEC4") {
      colors = new Float32Array((colorData.length / 4) * 3);

      for (let i = 0, j = 0; i < colorData.length; i += 4, j += 3) {
        colors[j] = colorData[i];
        colors[j + 1] = colorData[i + 1];
        colors[j + 2] = colorData[i + 2];
      }
    } else {
      throw new Error("COLOR_0 must be VEC3 or VEC4");
    }
  }

  // Extract the index information
  let indices: Uint16Array | Uint32Array | undefined;
  if (indexData) {
    if (indexData instanceof Uint16Array || indexData instanceof Uint32Array)
      indices = indexData;
    else if (indexData instanceof Uint8Array)
      indices = new Uint16Array(indexData);
    else throw new Error("Unsupported index component type");
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    tangents: tangents === undefined ? undefined : new Float32Array(tangents),
    uvs: uvs ? new Float32Array(uvs) : undefined,
    colors,
    indices,
  };
};

export default (renderer: Renderer) => {
  // Create our GLTF loader
  const io = new WebIO({ credentials: "include" });

  return async (gltfPath: string, baseColor?: Vec4) => {
    // Load the gltf
    const document = await io.read(gltfPath);

    // Traverse the hierarchy and create a GameObject for each node, applying the node's transform to the GameObject.
    const root = document.getRoot();
    const scene = root.getDefaultScene() ?? root.listScenes()[0];
    if (!scene) throw new Error("GLTF document has no scene");

    const createNode = async (node: Node): Promise<GltfNode> => {
      const gameNode = new GltfNode(node);
      const mesh = node.getMesh();

      // If it is a mesh we can add a renderable part for it
      if (mesh) {
        for (const primitive of mesh.listPrimitives()) {
          const material = await convertGltfMaterialToEngineMaterial(
            renderer,
            primitive.getMaterial(),
            baseColor,
          );
          const geometry = convertGltfGeometryToEngineGeometry(primitive);
          const partName = mesh.getName() || node.getName() || "GLTFPart";

          // Dynamically create a class for the GLTF part that extends RenderableGameObject
          const GLTFPart = class extends RenderableGameObject {
            public name: string = partName;

            constructor() {
              super(vec3(0, 0, 0), vec3(0, 0, 0), vec3(1, 1, 1), material);
            }

            protected override getGeometry(): Geometry {
              return geometry;
            }
          };

          gameNode.addChild(new GLTFPart());
        }
      }

      // Recursively create children for the node
      for (const child of node.listChildren()) {
        gameNode.addChild(await createNode(child));
      }

      return gameNode;
    };

    // For each node in the scene, create a GltfNode and add it to the sceneNodes array
    const sceneNodes: GltfNode[] = [];
    for (const node of scene.listChildren()) {
      sceneNodes.push(await createNode(node));
    }

    return class Gltf extends GameObject {
      public name: string = root.getName() || "GltfModel";
      constructor(position: Vec3, rotation: Vec3, scale: Vec3) {
        super(position, rotation, scale);
        // Add the scene nodes as children of this Gltf object
        for (const node of sceneNodes) this.addChild(node.clone());
      }
    };
  };
};
