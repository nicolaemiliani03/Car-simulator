// Original circuit layouts. Control points are [x, z, elevation, bank(rad)].
// The racing direction follows the order of the points; the start/finish
// line is at the first point.

function ovalPoints() {
  const pts = [];
  const straight = 760, radius = 210, step = 40;
  const bank = 0.2; // ~11.5 degrees
  // bottom straight (+x direction)
  for (let x = -straight / 2; x < straight / 2; x += step) pts.push([x, 0, 0, 0]);
  // right turn (counter-clockwise when seen from above, i.e. turning left)
  for (let a = -Math.PI / 2; a < Math.PI / 2; a += step / radius) {
    const ramp = Math.min(1, Math.min(a + Math.PI / 2, Math.PI / 2 - a) / 0.35);
    pts.push([straight / 2 + Math.cos(a) * radius, radius + Math.sin(a) * radius, 0, bank * ramp]);
  }
  for (let x = straight / 2; x > -straight / 2; x -= step) pts.push([x, 2 * radius, 0, 0]);
  for (let a = Math.PI / 2; a < Math.PI * 1.5; a += step / radius) {
    const ramp = Math.min(1, Math.min(a - Math.PI / 2, Math.PI * 1.5 - a) / 0.35);
    pts.push([-straight / 2 + Math.cos(a) * radius, radius + Math.sin(a) * radius, 0, bank * ramp]);
  }
  // start in the middle of the main straight
  return pts.slice(10).concat(pts.slice(0, 10));
}

export const TRACKS = [
  {
    id: 'valle',
    name: 'Autodromo Valle Verde',
    location: 'Colline toscane',
    description: 'Circuito veloce e scorrevole tra le colline, con saliscendi e curve in appoggio.',
    time: 'day',
    width: 13,
    runoff: 13,
    scenery: { trees: 2200, hills: 70, stands: true },
    points: [
      [0, 0, 0], [400, 0, 1], [580, 30, 3], [670, 130, 6], [640, 260, 9],
      [520, 320, 11], [420, 290, 12], [330, 330, 13], [300, 450, 15], [380, 560, 18],
      [560, 610, 20], [700, 710, 19], [670, 870, 15], [480, 910, 12], [220, 880, 10],
      [60, 760, 8], [-80, 650, 6], [-260, 630, 7], [-420, 700, 8], [-560, 640, 6],
      [-610, 480, 4], [-490, 360, 2], [-310, 300, 1], [-210, 200, 0.5], [-300, 90, 0], [-250, 10, 0], [-130, 0, 0],
    ],
  },
  {
    id: 'lago',
    name: 'Circuito del Lago',
    location: 'Prealpi lombarde',
    description: 'Pista tecnica e stretta attorno a un lago alpino. Staccate decise e chicane.',
    time: 'golden',
    width: 11.5,
    runoff: 11,
    scenery: { trees: 1800, hills: 160, stands: true, lake: { x: 60, z: 260, r: 95 } },
    points: [
      [0, 0, 0], [300, 0, 0], [420, 60, 1], [440, 180, 2], [360, 245, 3],
      [250, 220, 3], [195, 300, 4], [265, 400, 5], [225, 505, 6], [80, 540, 5],
      [-40, 460, 4], [-70, 340, 3], [-170, 285, 2], [-300, 305, 1], [-385, 220, 0.5],
      [-345, 95, 0], [-220, 55, 0], [-120, 0, 0],
    ],
  },
  {
    id: 'costa',
    name: 'Costa del Tramonto',
    location: 'Riviera ligure',
    description: 'Lungo tracciato costiero al tramonto: rettilinei velocissimi e un tratto in salita tra i pini.',
    time: 'sunset',
    width: 13.5,
    runoff: 14,
    scenery: { trees: 1600, hills: 110, stands: true, sea: { z: -230 } },
    points: [
      [0, 0, 2], [600, 0, 3], [900, -60, 3], [1100, -20, 4], [1200, 120, 8],
      [1120, 280, 14], [900, 320, 20], [760, 420, 26], [800, 600, 32], [700, 760, 36],
      [480, 790, 35], [300, 680, 30], [100, 720, 26], [-120, 640, 20], [-200, 460, 14],
      [-100, 320, 10], [-260, 200, 6], [-300, 60, 3], [-210, 4, 2], [-100, 0, 2],
    ],
  },
  {
    id: 'anello',
    name: 'Anello Alta Velocità',
    location: 'Pianura padana',
    description: 'Ovale sopraelevato per prove di velocità massima. Curve paraboliche a pieno gas.',
    time: 'overcast',
    width: 16,
    runoff: 8,
    scenery: { trees: 900, hills: 25, stands: true, concrete: true },
    points: ovalPoints(),
    smooth: true,
  },
];
