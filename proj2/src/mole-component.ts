import { createComponent, Types } from '@iwsdk/core';

export const MoleState = {
  Hidden: 0,
  Rising: 1,
  Up: 2,
  Falling: 3,
  Whacked: 4,
} as const;

export const MoleKind = {
  Normal: 0,
  Golden: 1,
  Bomb: 2,
} as const;

export const Mole = createComponent('Mole', {
  slot: { type: Types.Int8, default: 0 },
  state: { type: Types.Int8, default: MoleState.Hidden },
  kind: { type: Types.Int8, default: MoleKind.Normal },
  timer: { type: Types.Float32, default: 0 },
  height: { type: Types.Float32, default: 0 },
  speed: { type: Types.Float32, default: 4.5 },
});
