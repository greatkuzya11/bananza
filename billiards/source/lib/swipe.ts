export const SWIPE = {min:1, max:200, step:0.5, defaultValue:100} as const;

export function isSwipeSensitivity(value:unknown):value is number {
  return typeof value==='number' && value>=SWIPE.min && value<=SWIPE.max && (value-SWIPE.min)%SWIPE.step===0;
}
