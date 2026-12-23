const WORLD = Object.freeze({
  width: 1000,
  height: 700,
  speed: 160,
  radius: 60,
  entryRadius: 50,
  circle: { x: 500, y: 350, radius: 180 },
});

function seatPosition(index, count) {
  const angle = (index * Math.PI * 2) / Math.max(1, count) - Math.PI / 2;
  return {
    x: WORLD.circle.x + 135 * Math.cos(angle),
    y: WORLD.circle.y + 135 * Math.sin(angle),
    inCircle: true,
  };
}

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

export { WORLD, inside, proximity, seatPosition };
