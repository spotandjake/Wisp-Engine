import { vec3, vec4, radians, mult } from "mv-redux";
import Stats from "stats.js";
import { WebGpuUnavailableError } from "./engine/internal/errors";
import {
  // Item Movement Elements
  itemPositions,
  itemRotations,
  itemScales,
  toggleItemSliders,
} from "./menu";
// Engine
import Renderer, {
  RendererUpdateEvent,
  RendererTestEvent,
} from "./engine/renderer";
import Controller from "./engine/controller";
import GameObject from "./engine/prototypes/gameObject";
import Material from "./engine/prototypes/material";
import RenderableGameObject from "./engine/prototypes/renderableGameObject";
import getGLTFLoader from "./engine/primitives/gltf";
// Behaviors
import PlayerController from "./behaviors/playerController";
import SliderBehavior from "./behaviors/sliderBehavior";
import PickableBehavior from "./behaviors/pickableBehavior";
// Models
import World from "./engine/primitives/world";
import Camera from "./engine/primitives/camera";
import Plane from "./engine/primitives/plane";
import Cube from "./engine/primitives/cube";
import Light, { LightType } from "./engine/primitives/light";
import Player from "./objects/player";

import LazyGLTF from "./objects/lazyGltf";

// Get our dom items
const canvas = document.getElementById("screen") as HTMLCanvasElement;

// Create our stats display
const stats = new Stats();
stats.showPanel(0); // 0: fps, 1: ms, 2: mb, 3+: custom
document.body.appendChild(stats.dom);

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

// Re-usable behavior setup
const itemSliderBehavior = (gameObject: GameObject) =>
  new SliderBehavior(gameObject, itemPositions, itemRotations, itemScales);
const newPickableBehavior = (gameObject: GameObject) =>
  new PickableBehavior(itemSliderBehavior(gameObject), false);

// Get soundeffects
// https://pixabay.com/sound-effects/technology-low-ui-error-buzz-608634/
const invalid_pickable = new Audio("./sounds/error.mp3");

// Initiate our GLTF loader
const loadGLTF = getGLTFLoader(renderer);
const LightBulb = await loadGLTF("./models/light/scene.gltf");

// Create some behaviors
const controller = new Controller(window);

// Setup our scene
const world = new World();

// Setup our car lazily
const car = new LazyGLTF(
  vec3(40, 3.5, 0),
  vec3(0, 0, 0),
  vec3(0.05),
  "./models/tesla_2018_model_3/scene.gltf",
  renderer,
);
// const Car = await loadGLTF("./models/tesla_2018_model_3/scene.gltf");

// const car = new Car(vec3(40, 3.5, 0), vec3(0, 0, 0), vec3(0.05));
car.isPickable = true;
car.addBehavior(newPickableBehavior(car));
world.addChild(car);

// Setup our bed lazily
const bed = new LazyGLTF(
  vec3(6, 1.5, 20),
  vec3(0, (Math.PI / 2) * 2, 0),
  vec3(4),
  "./models/bed/scene.gltf",
  renderer,
);

bed.isPickable = true;
bed.addBehavior(newPickableBehavior(bed));
world.addChild(bed);

// Setup our house lazily
const house = new LazyGLTF(
  vec3(0, 1, 0),
  vec3(0, 0, 0),
  vec3(0.03, 0.03, 0.03),
  "./models/house/scene.gltf",
  renderer,
);
world.addChild(house);

// Setup our player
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

// Setup the ground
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
  ),
);
world.addChild(ground);

// Add the sun
const sun = new Light(
  vec3(0, 40, 0),
  vec3(radians(-45), radians(45), 0),
  LightType.Directional,
  0.125,
  1000.0,
  vec4(1, 1, 1, 1),
);
sun.addChild(new LightBulb(vec3(0, 0, 0), vec3(0, 0, 0), vec3(25)));
world.addChild(sun);

// Setup 3 distinct colored lights
const lightConfigs = [
  { color: vec4(1, 0, 0, 1), position: vec3(-20, 7, 0) },
  { color: vec4(0, 1, 0, 1), position: vec3(-7, 7, 20) },
  { color: vec4(0, 0, 1, 1), position: vec3(6, 7, 13) },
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
    vec3(0, 0, 0),
    vec3(0, 0, 0),
    vec3(10, 10, 10),
  );
  if (lightBulb.children[0] instanceof RenderableGameObject) {
    lightBulb.children[0].material = new Material(
      config.color,
      config.color,
      config.color,
      32,
    );
  }
  light.addChild(lightBulb);

  // Make the light bulb pickable
  light.isPickable = true;
  light.addBehavior(newPickableBehavior(light));

  // Add the light to the world
  world.addChild(light);
}

// Create our moveable items
const cubeMaterial = new Material(
  vec4(1, 1, 1, 1),
  vec4(1, 1, 1, 1),
  vec4(1, 1, 1, 1),
  32,
);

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
  itemObject.isPickable = true;
  itemObject.addBehavior(newPickableBehavior(itemObject));

  // Add the item to the world
  world.addChild(itemObject);
}

// Set our basic renderer properties
renderer.setScene(world);
renderer.setCamera(playerCamera);

// Handle picking of objects
const setPickable = (
  gameObject: GameObject | null,
  isEnabled: boolean,
): boolean => {
  if (gameObject === null) return false;

  // Set the pickable state of the object and its behaviors
  for (const behavior of gameObject.behaviors) {
    if (behavior instanceof PickableBehavior) {
      behavior.isEnabled = isEnabled;
    }
  }

  // Highlight the object if it is a renderable game object, otherwise check its children
  if (gameObject.isPickable) {
    const workQueue = [gameObject];
    while (workQueue.length > 0) {
      const currentObject = workQueue.pop()!;
      if (currentObject instanceof RenderableGameObject) {
        currentObject.isHighlighted = isEnabled;
      }
      workQueue.push(...currentObject.children);
    }
  }

  return gameObject.isPickable;
};
// Setup our picking
toggleItemSliders(false);
let previouslyPickedObject: GameObject | null = null;
canvas.addEventListener("click", async (event: MouseEvent) => {
  try {
    const pickedObject = await renderer.pick(event.clientX, event.clientY);
    // Clear the old object
    setPickable(previouslyPickedObject, false);
    previouslyPickedObject = null;
    // Set the new object
    let isPickable = setPickable(pickedObject, true);
    toggleItemSliders(isPickable);
    if (!isPickable) {
      // Play the error sound if the object is not pickable
      if (pickedObject != null) {
        invalid_pickable.currentTime = 0;
        invalid_pickable.play();
      }
      return; // If the object is not pickable, we don't want to set it as the previously picked object
    }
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

renderer.addEventListener("engineTest", (event: Event) => {
  if (!(event instanceof RendererTestEvent)) return;
  if (event.isStart) {
    stats.begin();
  } else {
    stats.end();
  }
});
