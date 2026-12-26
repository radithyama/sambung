import type { Bridge } from '../../common/api.js';

declare global {
  interface Window {
    readonly sambung: Bridge;
  }
}

export const bridge = window.sambung;
