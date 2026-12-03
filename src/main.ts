import { vec3, vec4, radians, mult } from "mv-redux";
import { WebGpuUnavailableError } from "./engine/internal/errors";
import {
  // Item Movement Elements
  itemPositions,
  itemRotations,
  itemScales,
} from "./menu";
// Engine
import Renderer, { RendererUpdateEvent } from "./engine/renderer";
import Controller from "./engine/controller";
import GameObject from "./engine/prototypes/gameObject";
import Material from "./engine/prototypes/material";
import RenderableGameObject from "./engine/prototypes/renderableGameObject";
import getGLTFLoader from "./engine/primitives/gltf";
// Behaviors
import PlayerController from "./behaviors/playerController";
import SliderBehavior from "./behaviors/sliderBehavior";
import SelectionBehavior from "./behaviors/selectionBehavior";
import ToggleBehavior from "./behaviors/toggleBehavior";
// Models
import World from "./engine/primitives/world";
import Camera from "./engine/primitives/camera";
import Plane from "./engine/primitives/plane";
import Cube from "./engine/primitives/cube";
import Light, { LightType } from "./engine/primitives/light";
import Player from "./objects/player";

// Get our dom items
const canvas = document.getElementById("screen") as HTMLCanvasElement;

// Setup our renderer
let renderer: Renderer;
try {
  renderer = new Renderer(canvas, vec3(0.5, 0.7, 1.0), vec3(0.15, 0.15, 0.15));
  await renderer.initialize();
} catch (error: unknown) {
  if (error instanceof WebGpuUnavailableError) {
    console.error(error);
    alert(
      "WebGPU is not available in your browser. Please try a different browser.",
    );
  }
  // Otherwise this error is completely unknown and unexpected
  throw error;
}

// Initiate our GLTF loader
const loadGLTF = getGLTFLoader(renderer);
const House = await loadGLTF("./models/house/scene.gltf");
const Bed = await loadGLTF("./models/bed/scene.gltf");
const LightBulb = await loadGLTF("./models/light/scene.gltf");

// Create some behaviors
const controller = new Controller(window);

// Setup our scene
const world = new World();

const ground = new Plane(
  vec3(-500, 0, -500),
  vec3(0, 0, 0),
  vec3(1000, 1, 1000),
  // Grass Green ground
  new Material(
    vec4(0.0, 1.0, 0.0, 1.0),
    vec4(1.0, 1.0, 1.0, 1.0),
    vec4(0.1, 0.1, 0.1, 1),
    16,
    null,
  ),
);
world.addChild(ground);
// const house = new House(vec3(0, 1, 0), vec3(0, 0, 0), vec3(0.03, 0.03, 0.03));
// world.addChild(house);
// const bed = new Bed(
//   vec3(6, 1.5, 20),
//   vec3(-Math.PI / 2, (Math.PI / 2) * 2, 0),
//   vec3(4),
// );
// world.addChild(bed);

const sun = new Light(
  vec3(0, 10, 0),
  vec3(radians(-45), radians(45), 0),
  LightType.Directional,
  0.05,
  1000.0,
  vec4(1, 1, 1, 1),
);
world.addChild(sun);

// Setup 3 distinct colored lights
const lightConfigs = [
  { color: vec4(1, 0, 0, 1), position: vec3(-5, 5, -5) },
  { color: vec4(0, 1, 0, 1), position: vec3(5, 5, -5) },
  { color: vec4(0, 0, 1, 1), position: vec3(0, 5, 5) },
];
for (const config of lightConfigs) {
  // Create our light
  const light = new Light(
    config.position,
    vec3(0, 0, 0),
    LightType.Point,
    10.0,
    15.0,
    mult(config.color, 0.1),
    config.color,
  );
  // Create a light bulb to visualize the light
  const lightBulb = new LightBulb(
    config.position,
    vec3(radians(-90), 0, 0),
    vec3(10, 10, 10),
  );
  if (lightBulb.children[0] instanceof RenderableGameObject) {
    lightBulb.children[0].material = new Material(
      config.color,
      config.color,
      config.color,
      32,
      null,
    );
  }
  light.addChild(lightBulb);

  // Add the light to the world
  world.addChild(light);
}

// NOTE: The numbers here were picked by hand to give a nice view of the scene.

const flashLight = new Light(
  vec3(0, 0, 0),
  vec3(0, 0, 0),
  LightType.Point,
  0.015,
  100.0,
  vec4(1, 1, 1, 1),
);
const playerCamera = new Camera(
  vec3(0, 0, 0),
  vec3(0, 0, 0),
  canvas.width / canvas.height,
);
const player = new Player(
  vec3(30, 2.5, -30),
  vec3(0, Math.PI / 2, 0),
  vec3(1, 1, 1),
  playerCamera,
);
player.addChild(flashLight);
const playerController = new PlayerController(controller, player, 10, 2);
player.addBehavior(playerController);
world.addChild(player);

// Create our moveable items
const itemSliderBehavior = (gameObject: GameObject) =>
  new SliderBehavior(gameObject, itemPositions, itemRotations, itemScales);

const cubeMaterial = new Material(
  vec4(1, 1, 1, 1),
  vec4(1, 1, 1, 1),
  vec4(1, 1, 1, 1),
  32,
  null,
);

const pickableBehaviorName = "Pickable" as const;

const items = [
  { position: vec3(20, 2, -10), rotation: vec3(0, 0, 0), scale: vec3(2, 2, 2) },
  { position: vec3(20, 2, 0), rotation: vec3(0, 0, 0), scale: vec3(2, 2, 2) },
  { position: vec3(20, 2, 10), rotation: vec3(0, 0, 0), scale: vec3(2, 2, 2) },
];

for (const item of items) {
  // Create the item itself
  const itemObject = new Cube(
    item.position,
    item.rotation,
    item.scale,
    cubeMaterial,
  );

  // Create the specific behavior for the item
  const itemBehavior = new ToggleBehavior(itemSliderBehavior(itemObject), pickableBehaviorName, false);
  itemObject.addBehavior(itemBehavior);

  // Add the item to the world
  world.addChild(itemObject);
}

// Set our basic renderer properties
renderer.setScene(world);
renderer.setCamera(playerCamera);

const setPickable = (gameObject: GameObject | null, isEnabled: boolean) => {
  if (gameObject === null) return;

  // Set the toggle behavior
  let isPickable = false;
  for (const behavior of gameObject.behaviors) {
    if (behavior instanceof ToggleBehavior && behavior.name === pickableBehaviorName) {
      behavior.isEnabled = isEnabled;
      isPickable = true;
    }
  }

  if (isPickable && gameObject instanceof RenderableGameObject) gameObject.isHighlighted = isEnabled;

  return isPickable;
}

// Setup our picking
let previouslyPickedObject: GameObject | null = null;
canvas.addEventListener("click", async (event: MouseEvent) => {
  try {
    const pickedObject = await renderer.pick(event.clientX, event.clientY);
    // Clear the old object
    setPickable(previouslyPickedObject, false);
    previouslyPickedObject = null;
    // Set the new object
    let isPickable = setPickable(pickedObject, true);
    if (!isPickable) return; // If the object is not pickable, we don't want to set it as the previously picked object
    previouslyPickedObject = pickedObject;
  } catch (error: unknown) {
    console.error("Picking failed:", error);
  }
});

// Expose a basic rendering loop
renderer.addEventListener("engineUpdate", (event: Event) => {
  if (!(event instanceof RendererUpdateEvent)) return;
  const { deltaTime, timeStamp } = event;
  // Update the world
  world.update(deltaTime);
});
