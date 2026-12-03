// This module collects our UI elements from the dom

// Item Movement Elements
export const itemPositions = {
  x: document.getElementById("ix") as HTMLInputElement,
  y: document.getElementById("iy") as HTMLInputElement,
  z: document.getElementById("iz") as HTMLInputElement,
};

export const itemRotations = {
  x: document.getElementById("iRotx") as HTMLInputElement,
  y: document.getElementById("iRoty") as HTMLInputElement,
  z: document.getElementById("iRotz") as HTMLInputElement,
};

export const itemScales = {
  x: document.getElementById("iScalex") as HTMLInputElement,
  y: document.getElementById("iScaley") as HTMLInputElement,
  z: document.getElementById("iScalez") as HTMLInputElement,
};

export const itemContainer = document.getElementById(
  "item-controls",
) as HTMLDivElement;

export const toggleItemSliders = (state: boolean) => {
  itemContainer.classList.toggle("hidden", !state);
};
