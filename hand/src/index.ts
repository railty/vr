import { World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { HandVisualizerSystem } from './hand-visualizer.js';
import { PanelSystem } from './panel.js';

World.create(
  document.getElementById('scene-container') as HTMLDivElement,
  projectOptions,
).then((world) => {
  world.registerSystem(HandVisualizerSystem);
  world.registerSystem(PanelSystem);
});
