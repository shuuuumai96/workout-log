export const stamp = () => new Date().toISOString();

export const identity = () => ({
  id: crypto.randomUUID(),
  created_at: stamp(),
  updated_at: stamp(),
});
