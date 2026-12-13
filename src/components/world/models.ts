import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  Matrix4,
  Vector3,
} from "three";

export const sites = [
  { name: "Newsroom", x: -5.7, z: -1.7, roof: "#eb5c35", yaw: 0.38 },
  { name: "Observatory", x: 5.7, z: -1.9, roof: "#35759c", yaw: -0.35 },
  { name: "Council", x: 0, z: -4.3, roof: "#615197", yaw: 0 },
  { name: "Exchange", x: 4, z: 3, roof: "#158476", yaw: -0.48 },
  { name: "Studio", x: -4, z: 3, roof: "#c64a60", yaw: 0.48 },
];
const wood = "#713f42",
  ivory = "#fff0bd",
  gold = "#ffbc38",
  slate = "#434061";
const circle = Math.PI * 2;

// Bake colored primitives into one static mesh per model.
function kit() {
  const vertices: number[] = [],
    colors: number[] = [];
  const cube = new BoxGeometry(),
    rock = new DodecahedronGeometry(1);
  const matrix = new Matrix4(),
    point = new Vector3();
  function add(
    g: BufferGeometry,
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    tilt = 0,
  ) {
    const color = new Color(c);
    matrix
      .makeRotationY(yaw)
      .multiply(new Matrix4().makeRotationZ(tilt))
      .scale(new Vector3(w, h, d))
      .setPosition(x, y, z);
    for (let i = 0; i < (g.index?.count ?? g.attributes.position.count); i++) {
      point
        .fromBufferAttribute(g.attributes.position, g.index?.getX(i) ?? i)
        .applyMatrix4(matrix);
      vertices.push(point.x, point.y, point.z);
      colors.push(color.r, color.g, color.b);
    }
  }
  function box(
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    tilt = 0,
  ) {
    add(cube, c, x, y, z, w, h, d, yaw, tilt);
  }
  function round(
    c: string,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    top = r,
    n = 10,
    depth = 1,
    tilt = 0,
  ) {
    add(
      new CylinderGeometry(top, r, h, n),
      c,
      x,
      y,
      z,
      1,
      1,
      depth,
      Math.PI / n,
      tilt,
    );
  }
  function ball(c: string, x: number, y: number, z: number, r: number, h = r) {
    add(rock, c, x, y, z, r, h, r);
  }
  function finish() {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(vertices, 3));
    g.setAttribute("color", new Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }
  return { box, round, ball, finish };
}

export function island() {
  const { box, round, ball, finish } = kit();
  let seed = 407;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  round("#70d7cb", 0, -0.94, 0, 10.8, 0.06, 10.8, 32, 0.78);
  round("#ffe09c", 0, -0.77, 0, 10.32, 0.38, 9.97, 32, 0.78);
  round("#b77853", 0, -0.48, 0, 9.98, 0.66, 9.72, 32, 0.78);
  round("#90bd59", 0, -0.14, 0, 9.84, 0.28, 9.75, 32, 0.78);
  round("#efc281", 0, 0.015, 0.5, 2.25, 0.04, 2.25, 16, 0.83);
  for (const { x, z } of sites) {
    box(
      "#efc281",
      x / 2,
      0.016,
      (z + 1) / 2,
      1.18,
      0.03,
      Math.hypot(x, z),
      Math.atan2(x, z),
    );
    round("#efc281", x, 0.02, z, 2.13, 0.04, 2.13, 10, 0.86);
  }
  for (let i = 0; i < 78; i++) {
    const a = i * 2.4,
      r = 8.45 + rand() * 1.15,
      x = r * Math.sin(a),
      z = r * 0.76 * Math.cos(a);
    if (z > 4.5 && Math.abs(x) < 5.9) continue;
    const h = (0.9 + rand() * 1.75) * (z > 1 ? 0.58 : 1);
    box(wood, x, h * 0.16, z, 0.18, h * 0.4, 0.18);
    const shade = ["#197562", "#267b54", "#418749", "#276453"][i % 4];
    round(shade, x, h * 0.52, z, h * 0.33, h * 0.68, 0, 7);
    round(
      i % 2 ? "#49a258" : "#33936b",
      x,
      h * 0.78,
      z,
      h * 0.255,
      h * 0.64,
      0,
      7,
    );
  }
  for (let i = 0; i < 145; i++) {
    const a = i * 2.4,
      r = 7.4 + rand() * 2.5,
      x = r * Math.sin(a),
      z = r * 0.76 * Math.cos(a);
    if (z > 4 && Math.abs(x) < 1.6) continue;
    ball(i % 4 ? "#64a047" : "#b3cf50", x, 0.09, z, 0.16 + rand() * 0.32);
    if (i % 2) ball(i % 3 ? gold : "#fff2ca", x, 0.32, z, 0.105);
  }
  for (let i = 0; i < 64; i++) {
    const a = i * 2.4,
      r = 10 + rand() * 0.65;
    ball(
      i % 2 ? "#716379" : "#968189",
      r * Math.sin(a),
      -0.7,
      r * 0.78 * Math.cos(a),
      0.16 + rand() * 0.52,
    );
  }
  // Plaza fountain and lanterns.
  round(slate, 0, 0.15, 0.5, 1.09, 0.29);
  round("#ffdd99", 0, 0.32, 0.5, 1.12, 0.14);
  round("#41caca", 0, 0.405, 0.5, 0.96, 0.05);
  round(slate, 0, 0.75, 0.5, 0.23, 0.85, 0.15);
  round(gold, 0, 1.14, 0.5, 0.29, 0.22, 0.62);
  round("#67e0ef", 0, 1.26, 0.5, 0.53, 0.06);
  ball(gold, 0, 1.55, 0.5, 0.24);
  for (const x of [-1, 1]) {
    for (const z of [2.6, 5.6, -2]) {
      box(slate, x * 1.55, 0.59, z, 0.1, 1.16, 0.1);
      box("#ffe279", x * 1.55, 1.26, z, 0.29, 0.37, 0.29);
      round(slate, x * 1.55, 1.52, z, 0.31, 0.2, 0, 4);
    }
  }
  box("#efc281", 0, 0.02, 4.48, 1.7, 0.04, 5.9);
  for (let i = 0; i < 13; i++)
    box(i % 2 ? "#bd7345" : "#ce8653", 0, 0.05, 7 + i * 0.27, 2, 0.17, 0.245);
  for (const x of [-0.88, 0.88])
    for (const z of [7, 8.4, 10.1]) round(wood, x, -0.31, z, 0.13, 1.36);
  for (let i = 0; i < 540; i++) {
    const x = rand() * 52 - 26,
      z = rand() * 40 - 20;
    if (Math.hypot(x, z / 0.78) > 10.7)
      box(
        i % 3 ? "#96d8cc" : "#fff4ce",
        x,
        -0.98,
        z,
        rand() * 0.88 + 0.12,
        0.014,
        0.042,
      );
  }
  for (const x of [-11.4, 11.7]) {
    const z = x < 0 ? 3 : -3.6;
    round(wood, x, -0.83, z, 0.43, 0.3, 0.64, 8, 2);
    box(wood, x, 0.12, z, 0.07, 2, 0.07);
    round(ivory, x, 0.29, z, 0.51, 1.38, 0, 3, 1.4);
    box("#e95138", x + 0.17, 1.05, z, 0.36, 0.18, 0.05);
  }
  return finish();
}

export function house(index: number) {
  const { box, round, ball, finish } = kit();
  const { roof } = sites[index];
  const hall = index === 2 || index === 3;
  box(slate, 0, 0.17, 0, 3, 0.32, 2.4);
  box(ivory, 0, 1, 0, 2.72, 1.63, 2.12);
  for (const y of [0.38, 1.7]) box(wood, 0, y, 0, 2.85, 0.14, 2.24);
  for (const x of [-1.32, 1.32])
    for (const z of [-1, 1]) box(wood, x, 1, z, 0.15, 1.69, 0.17);
  for (const x of [-0.88, 0.88]) {
    box(slate, x, 1, 1.084, 0.55, 0.78, 0.05);
    box("#ffcf54", x, 1, 1.12, 0.41, 0.61, 0.05);
    box(wood, x, 1, 1.16, 0.055, 0.6, 0.04);
    box(wood, x, 1, 1.16, 0.45, 0.05, 0.04);
    box(roof, x, 0.58, 1.13, 0.67, 0.12, 0.22);
    for (const z of [-0.48, 0.48])
      box(slate, Math.sign(x) * 1.37, 1, z, 0.04, 0.73, 0.5);
  }
  box(wood, 0, 0.89, 1.1, 0.68, 1.33, 0.15);
  box(roof, 0, 0.87, 1.19, 0.51, 1.17, 0.06);
  ball(gold, 0.16, 0.9, 1.25, 0.06);
  box("#dec5a4", 0, 0.14, 1.36, 1.11, 0.19, 0.49);
  box(wood, 0, 1.86, 0, 3.31, 0.16, 2.66);
  if (index === 1) {
    round(roof, 0, 1.99, 0, 1.34, 0.24);
    ball("#3f7fae", 0, 2.01, 0, 1.24, 1.24);
    round(gold, 0, 2.27, 0, 1.25, 0.1);
    round(slate, 0.76, 2.9, 0.1, 0.26, 1.62, 0.33, 10, 1, -1);
    round(gold, 1.41, 3.3, 0.1, 0.41, 0.23, 0.41, 10, 1, -1);
  } else {
    round(roof, 0, 2.36, 0, 2.37, 0.94, 0.72, 4, 0.81);
    box(gold, 0, 2.86, 0, 1.08, 0.1, 0.84);
    if (hall) {
      for (const x of [-1.31, -0.49, 0.49, 1.31]) {
        round("#fff4d2", x, 1, 1.36, 0.125, 1.55);
        box(gold, x, 1.72, 1.36, 0.32, 0.14, 0.32);
      }
      box(roof, 0, 1.86, 1.4, 3.36, 0.22, 0.44);
    } else {
      for (let i = -3; i <= 3; i++)
        box(i % 2 ? roof : ivory, i * 0.36, 1.56, 1.39, 0.36, 0.16, 0.77);
      box(wood, -0.83, 2.69, -0.43, 0.42, 1.32, 0.43);
      box(ivory, -0.83, 3.36, -0.43, 0.55, 0.15, 0.55);
    }
    if (index === 2) {
      box(ivory, 0, 3.18, 0, 1, 0.94, 0.92);
      box(slate, 0, 3.21, 0.47, 0.75, 0.75, 0.06);
      ball(ivory, 0, 3.22, 0.52, 0.33);
      box(wood, 0, 3.32, 0.85, 0.04, 0.23, 0.04);
      box(wood, 0.09, 3.21, 0.85, 0.2, 0.04, 0.04);
      round(roof, 0, 4, 0, 1, 0.87, 0, 4);
      ball(gold, 0, 4.47, 0, 0.11);
    } else if (index === 4) {
      box(slate, 0, 3.3, 0, 0.1, 1.04, 0.1);
      for (const t of [-0.74, 0.74])
        box(slate, 0, 3.69, 0, 1.28, 0.085, 0.085, 0, t);
      ball(gold, 0, 3.28, 0, 0.19);
    } else {
      box(wood, 0, 3.32, 0, 0.08, 1.13, 0.08);
      box(index === 3 ? gold : roof, 0.47, 3.64, 0, 0.92, 0.48, 0.07);
    }
  }
  return finish();
}
export function citizen(i: number) {
  const { box, ball, finish } = kit();
  const coat = [
    "#ed6446",
    "#9057ce",
    "#4284bf",
    "#30824a",
    "#dc4042",
    "#d88628",
    "#4f87cd",
    "#da597c",
    "#7a7189",
  ][i];
  for (const x of [-0.1, 0.1]) box(slate, x, 0.16, 0, 0.135, 0.31, 0.16);
  box(coat, 0, 0.46, 0, 0.43, 0.42, 0.32);
  box("#ffc18b", 0, 0.81, 0, 0.44, 0.4, 0.39);
  box(i % 2 ? wood : slate, 0, 0.99, -0.025, 0.5, 0.17, 0.46);
  for (const x of [-0.1, 0.1]) {
    box(slate, x, 0.83, 0.205, 0.05, 0.075, 0.03);
    ball("#ffc18b", x * 2.55, 0.4, 0, 0.085);
  }
  box(coat, 0, 1.09, 0, 0.53, 0.1, 0.52);
  box(coat, 0, 1.19, 0, 0.39, 0.18, 0.38);
  return finish();
}
