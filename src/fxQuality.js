// Shared effects budget set by the Graphics preset: 1 = every particle, lower = that
// fraction of spawns (Medium/Low). Particle systems read FX.k when they spawn.
export const FX = { k: 1 };
export const fxSkip = () => FX.k < 1 && Math.random() > FX.k;
