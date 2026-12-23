const WORLD = Object.freeze({
  width: 1000,
  height: 700,
  speed: 160,
  radius: 180,
  entryRadius: 160,
  circle: { x: 500, y: 350, radius: 180 },
});

function inside(position, previous = false) {
  const distance = Math.hypot(
    position.x - WORLD.circle.x,
    position.y - WORLD.circle.y,
  );
  return distance <= WORLD.circle.radius - (previous ? 0 : 10);
}

function proximity(a, b, previous = false) {
  const distance = Math.hypot(a.x - b.x, a.y - b.y);
  return distance < (previous ? WORLD.radius : WORLD.entryRadius);
}

export { WORLD, inside, proximity };
