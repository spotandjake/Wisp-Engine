import type { Vec3 } from "mv-redux";
import { vec3 } from "mv-redux";
import type Renderer from "../engine/renderer";
import GameObject from "../engine/prototypes/gameObject";
import getGLTFLoader from "../engine/primitives/gltf";

let loadGltf: ReturnType<typeof getGLTFLoader> | undefined = undefined;

/**
 * This class represents a lazily loaded GLTF model.
 *
 * It extends GameObject and loads the GLTF model without waiting, adding it as a child once it's
 * loaded. This allows for non-blocking loading of models in the scene.
 *
 * @example
 * const car = new LazyGLTF(
 *   vec3(40, 3.5, 0),
 *   vec3(0, 0, 0),
 *   vec3(0.05),
 *   "./models/tesla_2018_model_3/scene.gltf",
 *   renderer,
 * );
 * world.addChild(car);
 */
export default class LazyGLTF extends GameObject {
  constructor(
    position: Vec3,
    rotation: Vec3,
    scale: Vec3,
    gltfPath: string,
    renderer: Renderer,
  ) {
    super(position, rotation, scale);

    // Initialize the GLTF loader if it hasn't been initialized yet
    if (loadGltf === undefined) {
      loadGltf = getGLTFLoader(renderer);
    }
    // Load the gltf in the background (don't await it here, we want to load it lazily)
    this.load(gltfPath, loadGltf);
  }

  public async load(
    gltfPath: string,
    loadGltf: ReturnType<typeof getGLTFLoader>,
  ): Promise<void> {
    // Now that we are in an async function, we can await the loading of the GLTF model
    const model = await loadGltf(gltfPath);
    this.addChild(new model(vec3(0, 0, 0), vec3(0, 0, 0), vec3(1, 1, 1)));
  }
}
