import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  Vector3,
} from "three";

export const sites = [
  { name: "Newsroom", x: -5.8, z: -0.4, roof: "#6e3a32", yaw: Math.PI / 2, labelY: 3.9 },
  { name: "Observatory", x: -0.6, z: -6.8, roof: "#d93832", yaw: 0, labelY: 6.5 },
  { name: "Council", x: -5.8, z: -6.6, roof: "#c82e31", yaw: Math.PI / 2, labelY: 4.5 },
  { name: "Exchange", x: 3.6, z: -6.6, roof: "#269942", yaw: 0, labelY: 5.5 },
  { name: "Studio", x: 0.4, z: 0.2, roof: "#16a5e0", yaw: 0, labelY: 3.7 },
];

const wood = "#7d4f35",
  slate = "#3e4652",
  asphalt = "#7d8590",
  sidewalk = "#e6eaee",
  curb = "#cfd6de",
  grass = "#74c040",
  grassAlt = "#82cc49",
  white = "#f7f9fb",
  glass = "#274156",
  glassLit = "#436f8f",
  gold = "#f5c230";

// Bake colored primitives into one static vertex-colored mesh per model.
function kit() {
  const vertices: number[] = [],
    colors: number[] = [];
  const cube = new BoxGeometry(),
    rock = new DodecahedronGeometry(1),
    sphere = new IcosahedronGeometry(1, 1);
  const matrix = new Matrix4(),
    point = new Vector3(),
    quat = new Quaternion(),
    euler = new Euler(),
    scaleVec = new Vector3(),
    posVec = new Vector3();

  function add(
    g: BufferGeometry,
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const color = new Color(c);
    euler.set(rx, ry, rz, "YXZ");
    quat.setFromEuler(euler);
    posVec.set(x, y, z);
    scaleVec.set(w, h, d);
    matrix.compose(posVec, quat, scaleVec);
    const count = g.index?.count ?? g.attributes.position.count;
    for (let i = 0; i < count; i++) {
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
    ry = 0,
    rz = 0,
    rx = 0,
  ) {
    add(cube, c, x, y, z, w, h, d, rx, ry, rz);
  }

  function round(
    c: string,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    top = r,
    n = 8,
    depth = 1,
    rz = 0,
    rx = 0,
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
      rx,
      Math.PI / n,
      rz,
    );
  }

  function ball(c: string, x: number, y: number, z: number, r: number, h = r) {
    add(rock, c, x, y, z, r, h, r);
  }

  function orb(c: string, x: number, y: number, z: number, r: number, h = r) {
    add(sphere, c, x, y, z, r, h, r);
  }

  function finish() {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(vertices, 3));
    g.setAttribute("color", new Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }

  return { box, round, ball, orb, finish };
}

export function island() {
  const { box, round, ball, finish } = kit();
  let seed = 917;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function pine(x: number, z: number, scale = 1, tone = 0) {
    const greens = [
      ["#166b38", "#208443", "#2da04e"],
      ["#1c7c3e", "#2b9b49", "#47b84f"],
      ["#93b82d", "#b5d636", "#d2e342"],
    ][tone % 3];
    box(wood, x, 0.35 * scale, z, 0.22 * scale, 0.7 * scale, 0.22 * scale);
    round(greens[0], x, 1.05 * scale, z, 0.85 * scale, 1.15 * scale, 0.08, 7);
    round(greens[1], x, 1.75 * scale, z, 0.68 * scale, 1.0 * scale, 0.06, 7);
    round(greens[2], x, 2.38 * scale, z, 0.46 * scale, 0.82 * scale, 0, 7);
  }

  function leafy(x: number, z: number, scale = 1, tone = 0) {
    const canopy = ["#8ed432", "#a8de38", "#65b532", "#cde03b", "#459e3d"][
      tone % 5
    ];
    box(wood, x, 0.42 * scale, z, 0.2 * scale, 0.85 * scale, 0.2 * scale);
    ball(canopy, x, 1.25 * scale, z, 0.78 * scale, 0.86 * scale);
    ball(canopy, x + 0.22 * scale, 1.05 * scale, z - 0.18 * scale, 0.44 * scale);
  }

  function car(x: number, z: number, color: string, yaw = 0, truck = false) {
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    const local = (lx: number, ly: number, lz: number, w: number, h: number, d: number, c: string) => {
      box(c, x + lx * cos + lz * sin, ly, z - lx * sin + lz * cos, w, h, d, yaw);
    };
    if (truck) {
      local(0, 0.24, 0.22, 0.62, 0.32, 0.52, color);
      local(0, 0.45, 0.24, 0.56, 0.24, 0.36, color);
      local(0, 0.46, 0.43, 0.46, 0.16, 0.04, glassLit);
      local(0, 0.28, -0.34, 0.64, 0.28, 0.72, "#e8edf2");
      for (const wx of [-0.31, 0.31])
        for (const wz of [-0.46, 0.3]) local(wx, 0.11, wz, 0.1, 0.2, 0.22, "#22262e");
    } else {
      local(0, 0.21, 0, 0.56, 0.22, 1.05, color);
      local(0, 0.39, -0.05, 0.48, 0.2, 0.54, color);
      local(0, 0.4, 0.23, 0.42, 0.14, 0.04, glassLit);
      local(0, 0.4, -0.33, 0.42, 0.14, 0.04, glassLit);
      for (const wx of [-0.29, 0.29])
        for (const wz of [-0.32, 0.32]) local(wx, 0.1, wz, 0.09, 0.18, 0.2, "#22262e");
    }
  }

  function bench(x: number, z: number, ry = 0) {
    box("#9a623f", x, 0.24, z, 0.68, 0.07, 0.26, ry);
    box("#7d4d30", x, 0.37, z - 0.1, 0.68, 0.18, 0.06, ry);
    box(slate, x - 0.26, 0.14, z, 0.07, 0.2, 0.22, ry);
    box(slate, x + 0.26, 0.14, z, 0.07, 0.2, 0.22, ry);
  }

  function lamp(x: number, z: number) {
    box(slate, x, 0.72, z, 0.08, 1.44, 0.08);
    box(slate, x + 0.14, 1.4, z, 0.32, 0.06, 0.06);
    box("#fff6bf", x + 0.26, 1.34, z, 0.14, 0.1, 0.12);
  }

  // 1. Lush daylight grass base & beveled diorama slab.
  box("#6c523b", 0, -0.52, 0, 32, 0.76, 32);
  box(grass, 0, -0.08, 0, 32, 0.16, 32);
  // Subtle grass meadow patches along outer edges.
  box(grassAlt, -12.8, -0.01, -1.5, 5.2, 0.04, 24);
  box(grassAlt, 1.5, -0.01, -12.6, 24, 0.04, 5.2);
  box(grassAlt, 12.6, -0.01, -1.0, 5.2, 0.04, 24);

  // 2. Turquoise river along back-left edge (x = -10.3, z = -14..+14).
  box("#947c5b", -10.3, -0.06, 0, 2.75, 0.1, 29.5);
  box("#1ec0da", -10.3, -0.01, 0, 2.35, 0.08, 29.5);
  for (let z = -12.5; z <= 12.5; z += 1.65) {
    box("#6ee8fa", -10.45 + (z % 2) * 0.25, 0.04, z, 0.22, 0.02, 0.95);
    box("#e9fdff", -9.85 - (z % 3) * 0.15, 0.045, z + 0.6, 0.12, 0.02, 0.7);
  }
  for (let z = -12; z <= 12; z += 2.2) {
    ball("#7e8792", -11.45, 0.1, z + rand() * 0.6, 0.22 + rand() * 0.18, 0.16);
  }

  // 3. Wooden boardwalk along the riverfront (x = -8.4, z = -11.5..+11.5).
  box("#5c3a25", -8.45, 0.05, -0.5, 1.5, 0.12, 23.2);
  for (let z = -11.8; z <= 10.8; z += 0.34) {
    box(Math.round(z * 3) % 2 ? "#8f5c3e" : "#7d4e33", -8.45, 0.13, z, 1.48, 0.06, 0.28);
  }
  // Boardwalk railing posts & top rails on river edge.
  box("#6c432b", -9.14, 0.45, -0.5, 0.07, 0.07, 22.8);
  for (let z = -11.5; z <= 10.5; z += 1.6) {
    box("#5d3823", -9.14, 0.28, z, 0.09, 0.38, 0.09);
  }
  // Stone PARK archway opening clearly in the plaza gap between Newsroom and Council.
  const archX = -7.35,
    archZ = -3.55;
  box(sidewalk, -5.8, 0.08, -3.55, 3.6, 0.08, 2.3);
  for (const dz of [-1.02, 1.02]) {
    box("#9aa1aa", archX, 0.78, archZ + dz, 0.52, 1.52, 0.52);
    box("#c8cfd7", archX, 1.58, archZ + dz, 0.62, 0.16, 0.62);
    box("#7d8590", archX, 0.16, archZ + dz, 0.64, 0.26, 0.64);
  }
  box("#a5acb5", archX, 1.88, archZ - 0.74, 0.46, 0.36, 0.62, 0, 0, 0.48);
  box("#a5acb5", archX, 1.88, archZ + 0.74, 0.46, 0.36, 0.62, 0, 0, -0.48);
  box("#b5bcc5", archX, 2.12, archZ, 0.48, 0.28, 1.05);
  // Purple "PARK" block lettering silhouette on top of the stone arch.
  for (let i = 0; i < 4; i++) {
    box("#a645cf", archX + 0.06, 2.48, archZ - 0.58 + i * 0.38, 0.16, 0.44, 0.24);
  }
  // Stepped turquoise plaza fountain in front of Newsroom (matching the reference theatre plaza).
  box("#525c68", -4.15, 0.22, -0.4, 0.95, 0.26, 1.45);
  box("#25c5dc", -4.15, 0.36, -0.4, 0.78, 0.06, 1.26);
  round("#3b444f", -4.15, 0.56, -0.4, 0.18, 0.42, 0.12, 8);
  ball("#96f2ff", -4.15, 0.84, -0.4, 0.16);
  for (const dz of [-5.2, -1.6, 2.2, 5.4]) {
    bench(-7.9, dz, Math.PI / 2);
  }

  // 4. Crisp asphalt road network & white markings.
  // Up-right avenues (constant x):
  box(asphalt, -2.8, 0.02, -0.6, 2.1, 0.05, 22.8);
  box(asphalt, 4.0, 0.02, 0.4, 2.1, 0.05, 20.6);
  box(asphalt, 9.6, 0.02, 0.2, 1.9, 0.05, 19.6);
  // Down-right cross streets (constant z):
  box(asphalt, 0.9, 0.02, -3.5, 18.8, 0.05, 2.0);
  box(asphalt, 0.9, 0.02, 3.6, 18.8, 0.05, 2.0);
  box(asphalt, 1.2, 0.02, 9.8, 17.8, 0.05, 2.0);
  box(asphalt, 1.2, 0.02, -9.6, 16.8, 0.05, 1.8);

  // White dashed lane markings along avenues & streets.
  for (let z = -8.6; z <= 8.8; z += 1.25) {
    if (Math.abs(z + 3.5) < 1.2 || Math.abs(z - 3.6) < 1.2) continue;
    box(white, -2.8, 0.05, z, 0.08, 0.015, 0.58);
    box(white, 4.0, 0.05, z, 0.08, 0.015, 0.58);
    if (z > -8 && z < 8.6) box(white, 9.6, 0.05, z, 0.08, 0.015, 0.58);
  }
  for (let x = -7.2; x <= 8.8; x += 1.25) {
    if (Math.abs(x + 2.8) < 1.2 || Math.abs(x - 4.0) < 1.2) continue;
    box(white, x, 0.05, -3.5, 0.58, 0.015, 0.08);
    box(white, x, 0.05, 3.6, 0.58, 0.015, 0.08);
    if (x > -6.4) box(white, x, 0.05, 9.8, 0.58, 0.015, 0.08);
  }

  // Zebra crosswalks at the key intersections.
  const intersections: [number, number][] = [
    [-2.8, -3.5],
    [-2.8, 3.6],
    [4.0, -3.5],
    [4.0, 3.6],
    [4.0, 9.8],
    [9.6, 3.6],
  ];
  for (const [ix, iz] of intersections) {
    for (let s = -0.68; s <= 0.68; s += 0.34) {
      box(white, ix + s, 0.052, iz + 1.18, 0.15, 0.015, 0.52);
      box(white, ix + s, 0.052, iz - 1.18, 0.15, 0.015, 0.52);
      box(white, ix + 1.22, 0.052, iz + s, 0.52, 0.015, 0.15);
      box(white, ix - 1.22, 0.052, iz + s, 0.52, 0.015, 0.15);
    }
  }
  // Signature red-and-white mini-roundabout dots at right-side intersections.
  for (const [rx, rz] of [
    [4.0, 3.6],
    [9.6, 3.6],
    [4.0, -3.5],
  ]) {
    round(white, rx, 0.052, rz, 0.54, 0.02, 0.54, 14);
    round("#d9443c", rx, 0.058, rz, 0.36, 0.02, 0.36, 14);
    round(white, rx, 0.064, rz, 0.14, 0.02, 0.14, 10);
  }

  // 5. Raised pale-gray concrete sidewalk blocks framing each city block.
  const blocks: [number, number, number, number][] = [
    [-5.8, -6.5, 3.7, 3.9], // Council block
    [-5.8, -0.6, 3.7, 3.8], // Newsroom block
    [-5.8, 5.4, 3.7, 3.5], // Construction site block
    [0.6, -6.6, 4.6, 4.1], // Observatory + Exchange plaza
    [0.6, 0.05, 4.6, 5.0], // Studio + Orange Cafe block
    [0.6, 6.7, 4.6, 4.1], // Community Hub + Welcome plaza
    [6.8, -6.6, 3.5, 4.1], // Magenta Tower + back-right plaza
    [6.8, 0.05, 3.5, 5.0], // Monitor Tech Tower block
    [6.8, 6.7, 3.5, 4.1], // Three Residential Cottages block
  ];
  for (const [bx, bz, bw, bd] of blocks) {
    box(curb, bx, 0.06, bz, bw + 0.14, 0.1, bd + 0.14);
    box(sidewalk, bx, 0.09, bz, bw, 0.08, bd);
  }
  // Extra Exchange right-plaza extension around x=3.6, z=-6.6.
  box(curb, 3.6, 0.06, -6.6, 2.8, 0.1, 4.1);
  box(sidewalk, 3.6, 0.09, -6.6, 2.66, 0.08, 3.96);

  // 6. FRONT-LEFT BLOCK: Sports Field, Bleachers & Dugout (x = -4.6, z = +11.4? Put right at x = -5.4, z = +10.2 & shift front street cleanly).
  // Place sports field cleanly in front-left at x = -6.0, z = +9.6 (left of front road).
  const fx = -5.7,
    fz = 9.7;
  box(sidewalk, fx, 0.08, fz, 5.2, 0.12, 3.8);
  // Striped bright green pitch.
  for (let i = 0; i < 6; i++) {
    box(
      i % 2 ? "#65b72d" : "#76c839",
      fx - 1.5 + i * 0.62,
      0.16,
      fz,
      0.62,
      0.04,
      2.65,
    );
  }
  // White soccer field lines.
  box(white, fx + 0.05, 0.185, fz - 1.28, 3.65, 0.02, 0.06);
  box(white, fx + 0.05, 0.185, fz + 1.28, 3.65, 0.02, 0.06);
  box(white, fx - 1.75, 0.185, fz, 0.06, 0.02, 2.62);
  box(white, fx + 1.85, 0.185, fz, 0.06, 0.02, 2.62);
  box(white, fx + 0.05, 0.185, fz, 0.06, 0.02, 2.62);
  round(white, fx + 0.05, 0.185, fz, 0.46, 0.02, 0.46, 14);
  round("#76c839", fx + 0.05, 0.19, fz, 0.39, 0.02, 0.39, 14);
  // Two red goals.
  for (const gx of [fx - 1.78, fx + 1.88]) {
    box("#d94034", gx, 0.44, fz, 0.12, 0.06, 0.88);
    box("#d94034", gx, 0.28, fz - 0.42, 0.07, 0.34, 0.07);
    box("#d94034", gx, 0.28, fz + 0.42, 0.07, 0.34, 0.07);
  }
  // Stepped concrete bleachers along left side of field + tiny colorful fans.
  for (let tier = 0; tier < 4; tier++) {
    box(
      tier % 2 ? "#c5ccd4" : "#aeb6c0",
      fx - 2.2 - tier * 0.24,
      0.26 + tier * 0.2,
      fz,
      0.24,
      0.2 + tier * 0.36,
      2.7,
    );
  }
  const fanColors = ["#e5534b", "#3b82f6", "#f5b82e", "#10b981", "#ec4899"];
  for (let i = 0; i < 8; i++) {
    const tier = i % 3;
    const fzPos = fz - 1.0 + i * 0.29;
    box(fanColors[i % 5], fx - 2.18 - tier * 0.24, 0.52 + tier * 0.36, fzPos, 0.14, 0.2, 0.14);
    ball("#ffd0a0", fx - 2.18 - tier * 0.24, 0.68 + tier * 0.36, fzPos, 0.08);
  }
  // Team dugout shelter with yellow stripe on the right side of the field.
  box("#4d5662", fx + 2.24, 0.45, fz - 0.45, 0.65, 0.64, 1.45);
  box(gold, fx + 2.24, 0.78, fz - 0.45, 0.72, 0.1, 1.54);
  // Tiny soccer players on the pitch.
  for (const [px, pz, pc] of [
    [fx - 0.7, fz - 0.3, "#e53e3e"],
    [fx + 0.5, fz + 0.4, "#2563eb"],
    [fx + 0.1, fz - 0.1, "#e53e3e"],
    [fx - 0.3, fz + 0.5, "#2563eb"],
  ] as const) {
    box(pc, px, 0.32, pz, 0.13, 0.22, 0.13);
    ball("#ffd0a0", px, 0.48, pz, 0.075);
  }

  // 7. MID-LEFT BLOCK: Construction Site & Tall Yellow Tower Crane (x = -5.8, z = +5.4).
  const cx = -5.8,
    cz = 5.4;
  // Concrete frame structure under construction.
  box("#aeb6be", cx - 0.45, 0.2, cz + 0.1, 2.2, 0.18, 2.1);
  box("#c4cbd2", cx - 0.45, 1.05, cz + 0.1, 2.1, 0.14, 2.0);
  box("#c4cbd2", cx - 0.45, 1.9, cz + 0.1, 2.1, 0.14, 2.0);
  for (const px of [-1.4, -0.45, 0.5]) {
    for (const pz of [-0.8, 0.1, 1.0]) {
      box("#8f98a2", cx + px, 1.25, cz + pz, 0.16, 2.2, 0.16);
    }
  }
  // Yellow safety railing along upper floor.
  box(gold, cx - 0.45, 2.12, cz + 1.08, 2.1, 0.06, 0.06);
  box(gold, cx + 0.58, 2.12, cz + 0.1, 0.06, 0.06, 2.0);
  // Tall Yellow Tower Crane right beside the frame!
  const tx = cx + 1.15,
    tz = cz + 0.65;
  box("#7d8590", tx, 0.25, tz, 0.85, 0.3, 0.85);
  // Mast vertical lattice columns.
  for (const mx of [-0.16, 0.16]) {
    for (const mz of [-0.16, 0.16]) {
      box("#f2bc24", tx + mx, 2.35, tz + mz, 0.07, 4.1, 0.07);
    }
  }
  for (let y = 0.65; y <= 4.15; y += 0.45) {
    box("#d99c14", tx, y, tz, 0.38, 0.05, 0.38);
  }
  // Operator cab.
  box("#f2bc24", tx + 0.12, 4.35, tz + 0.14, 0.44, 0.42, 0.44);
  box(glassLit, tx + 0.24, 4.37, tz + 0.24, 0.28, 0.24, 0.28);
  // Crane peak & long horizontal yellow jib pointing across construction site!
  round("#f2bc24", tx, 4.82, tz, 0.22, 0.52, 0.05, 4);
  box("#f2bc24", tx - 1.3, 4.46, tz - 0.4, 4.2, 0.24, 0.28, 0.32);
  // Counterweight blocks at rear of jib.
  box("#6c747e", tx + 0.92, 4.42, tz + 0.32, 0.62, 0.34, 0.38, 0.32);
  // Suspension cable + hoisted concrete block!
  box("#38404a", tx - 2.3, 3.25, tz - 0.72, 0.035, 2.15, 0.035);
  box("#b8c0c8", tx - 2.3, 2.08, tz - 0.72, 0.48, 0.38, 0.48, 0.3);
  // Gravel pile & little yellow loader.
  ball("#9ea6ae", cx + 0.85, 0.22, cz - 0.95, 0.48, 0.3);
  car(cx + 1.25, cz - 0.45, "#f2bc24", Math.PI / 2, true);

  // 8. CENTER-RIGHT MID: Orange Corner Cafe (x = +1.9, z = -1.65, sharing center block with Studio!).
  const fxCafe = 1.95,
    fzCafe = -1.65;
  box("#ea8122", fxCafe, 0.98, fzCafe, 2.1, 1.72, 1.9);
  box("#d36d16", fxCafe, 1.88, fzCafe, 2.22, 0.14, 2.02);
  box("#c4cfd8", fxCafe, 1.84, fzCafe, 1.94, 0.06, 1.74);
  // Storefront glass & warm door.
  box(glass, fxCafe + 1.06, 0.72, fzCafe, 0.05, 0.92, 1.48);
  box(glass, fxCafe, 0.72, fzCafe + 0.96, 1.48, 0.92, 0.05);
  // Iconic red-and-white striped cafe awnings on both street fronts!
  for (let i = -3; i <= 3; i++) {
    box(
      i % 2 ? "#dc3b32" : white,
      fxCafe + 1.24,
      1.26,
      fzCafe + i * 0.24,
      0.44,
      0.1,
      0.24,
      0,
      -0.32,
    );
    box(
      i % 2 ? "#dc3b32" : white,
      fxCafe + i * 0.24,
      1.26,
      fzCafe + 1.14,
      0.24,
      0.1,
      0.44,
      0,
      0,
      0.32,
    );
  }
  // Rooftop cafe sign board & umbrella patio.
  box(white, fxCafe + 0.2, 2.34, fzCafe + 0.75, 1.45, 0.68, 0.14);
  box("#d96b14", fxCafe + 0.2, 2.34, fzCafe + 0.82, 1.28, 0.48, 0.06);
  // Little yellow cafe sign bars.
  for (let i = -2; i <= 2; i++) {
    box("#fff6d6", fxCafe + 0.2 + i * 0.24, 2.34, fzCafe + 0.86, 0.12, 0.26, 0.04);
  }
  box("#8f5b3c", fxCafe - 0.45, 2.08, fzCafe - 0.3, 0.05, 0.45, 0.05);
  round("#2ca963", fxCafe - 0.45, 2.38, fzCafe - 0.3, 0.42, 0.14, 0.06, 8);

  // 9. FAR-TOP-RIGHT: Vibrant Magenta Media / Agency Tower (x = +6.9, z = -6.8).
  const mx = 6.9,
    mz = -6.8;
  box("#f1f3f6", mx, 2.35, mz, 2.45, 4.45, 2.35);
  box("#c93ab8", mx - 0.06, 2.42, mz + 1.18, 2.15, 3.65, 0.12);
  box("#d74fc6", mx + 1.24, 2.42, mz, 0.12, 3.65, 1.95);
  // Stylish white accent bars on magenta facade & magenta rooftop box.
  for (let row = 0; row < 3; row++) {
    box(white, mx - 0.06, 1.3 + row * 0.95, mz + 1.25, 1.55, 0.14, 0.04);
    box(glass, mx + 1.31, 1.2 + row * 0.95, mz - 0.4, 0.04, 0.62, 0.48);
    box(glass, mx + 1.31, 1.2 + row * 0.95, mz + 0.4, 0.04, 0.62, 0.48);
  }
  box("#d64cc5", mx + 0.25, 4.86, mz - 0.25, 1.05, 0.56, 1.05);
  box("#949da8", mx - 0.6, 4.72, mz + 0.45, 0.62, 0.28, 0.55);

  // 10. RIGHT-MID: Charcoal & Lime Tech Building with Giant Rooftop Monitor (x = +6.8, z = -0.3).
  const gx = 6.8,
    gz = -0.3;
  box("#4d5560", gx, 2.1, gz, 2.35, 3.95, 2.35);
  // Bright lime-green window strip bands wrapping around the tower!
  for (let fl = 0; fl < 3; fl++) {
    const wy = 1.35 + fl * 0.92;
    box("#96d236", gx, wy, gz + 1.19, 1.88, 0.54, 0.06);
    box("#96d236", gx - 1.19, wy, gz, 0.06, 0.54, 1.88);
    box("#96d236", gx + 1.19, wy, gz, 0.06, 0.54, 1.88);
    for (const d of [-0.58, 0, 0.58]) {
      box(slate, gx + d, wy, gz + 1.23, 0.06, 0.54, 0.04);
      box(slate, gx - 1.23, wy, gz + d, 0.04, 0.54, 0.06);
    }
  }
  // Black-and-yellow striped street awning!
  for (let i = -3; i <= 3; i++) {
    box(
      i % 2 ? "#21262e" : "#f5cc2e",
      gx + i * 0.28,
      0.86,
      gz + 1.34,
      0.28,
      0.1,
      0.42,
      0,
      0,
      0.32,
    );
  }
  // Giant white-and-gray Desktop Monitor sculpture on the roof!
  box("#cdd4dc", gx, 4.22, gz, 0.65, 0.14, 0.55);
  box("#adb6c2", gx, 4.48, gz, 0.26, 0.42, 0.22);
  box("#edf1f5", gx, 5.15, gz - 0.12, 1.75, 1.15, 0.24, -0.35);
  box("#5d6a7a", gx, 5.15, gz - 0.01, 1.48, 0.88, 0.08, -0.35);
  // Keyboard pad in front of monitor on roof.
  box("#e2e7ed", gx + 0.12, 4.16, gz + 0.62, 1.1, 0.08, 0.42, -0.35);

  // 11. FRONT-CENTER-LEFT: Cozy Community Hub Cottage (x = +0.5, z = +6.5).
  const hx = 0.5,
    hz = 6.5;
  box("#eef1f4", hx, 0.72, hz, 1.85, 1.16, 1.65);
  round("#962c32", hx, 1.66, hz, 1.68, 0.74, 0.28, 4, 0.92);
  box("#52262b", hx, 0.58, hz + 0.84, 0.46, 0.86, 0.08);
  box("#94d236", hx - 0.58, 0.74, hz + 0.84, 0.38, 0.42, 0.06);
  box("#94d236", hx + 0.58, 0.74, hz + 0.84, 0.38, 0.42, 0.06);
  // Signature crimson circular sign facing 45° toward the isometric viewer!
  box("#6c747e", hx - 0.78, 1.68, hz + 0.75, 0.08, 1.15, 0.08);
  box("#c92c34", hx - 0.78, 2.34, hz + 0.75, 1.08, 0.88, 0.16, Math.PI / 4);
  box(white, hx - 0.72, 2.34, hz + 0.81, 0.84, 0.56, 0.05, Math.PI / 4);
  box("#c92c34", hx - 0.69, 2.34, hz + 0.84, 0.66, 0.38, 0.04, Math.PI / 4);

  // 12. FRONT-RIGHT BLOCK: Three Charming Residential Cottages with White Picket Fences!
  const cottages: [number, number, string][] = [
    [6.1, 5.5, "#df5833"], // terracotta
    [7.7, 5.5, "#424752"], // charcoal
    [6.9, 7.5, "#a62432"], // deep crimson
  ];
  for (const [rx, rz, roofCol] of cottages) {
    box("#f5f2e8", rx, 0.65, rz, 1.32, 1.05, 1.24);
    round(roofCol, rx, 1.48, rz, 1.18, 0.66, 0.12, 4, 0.94);
    box("#6d4635", rx + 0.35, 1.56, rz - 0.25, 0.22, 0.54, 0.22);
    box(wood, rx, 0.48, rz + 0.64, 0.32, 0.64, 0.06);
    for (const wx of [-0.38, 0.38]) {
      box(glassLit, rx + wx, 0.72, rz + 0.64, 0.28, 0.32, 0.05);
      box(glassLit, rx - 0.68, 0.72, rz + wx * 0.7, 0.05, 0.32, 0.28);
    }
    // White picket fence accents.
    for (let f = -0.65; f <= 0.65; f += 0.26) {
      box(white, rx + f, 0.24, rz + 0.88, 0.07, 0.26, 0.04);
    }
  }

  // 13. FRONT-BOTTOM WELCOME LAWN & GREEN ARCHED SIGN facing 45° toward the viewer!
  const wx = 3.8,
    wz = 11.7;
  box("#7acc3b", wx, 0.06, wz, 5.2, 0.12, 2.5);
  const wAngle = Math.PI / 4;
  const wCos = Math.cos(wAngle),
    wSin = Math.sin(wAngle);
  const wLocal = (lx: number, ly: number, lz: number, w: number, h: number, d: number, c: string) => {
    box(c, wx + lx * wCos + lz * wSin, ly, wz - 0.3 - lx * wSin + lz * wCos, w, h, d, wAngle);
  };
  wLocal(-0.78, 0.45, 0, 0.11, 0.82, 0.11, "#5d3b27");
  wLocal(0.78, 0.45, 0, 0.11, 0.82, 0.11, "#5d3b27");
  wLocal(0, 1.0, 0, 1.98, 0.84, 0.14, "#257a3c");
  wLocal(0, 1.48, 0, 1.32, 0.28, 0.14, "#257a3c");
  wLocal(0, 1.18, 0.08, 1.32, 0.1, 0.04, white);
  wLocal(0, 0.96, 0.08, 1.66, 0.16, 0.04, white);
  wLocal(0, 0.74, 0.08, 1.42, 0.08, 0.04, gold);
  // Scattered decorative gray rocks & lime bushes across the welcome lawn.
  for (let i = 0; i < 16; i++) {
    const rx = wx - 2.0 + rand() * 4.0;
    const rz = wz - 0.1 + rand() * 1.3;
    ball(i % 3 ? "#9098a3" : "#6bb833", rx, 0.18, rz, 0.14 + rand() * 0.2, 0.12);
  }

  // 14. Colorful Low-Poly Cars & Vans along streets and parking bays!
  car(-2.3, -1.8, "#d93c36", 0);
  car(-3.3, 1.4, "#2a84c6", Math.PI);
  car(-2.3, 5.2, "#f2bc24", 0);
  car(3.5, -1.0, "#1da89c", Math.PI);
  car(4.5, 1.8, "#e67e22", 0);
  car(0.4, -3.0, "#d93c36", Math.PI / 2);
  car(1.6, 3.1, "#f2bc24", -Math.PI / 2);
  car(-0.4, 4.1, "#3b82f6", Math.PI / 2);
  car(2.4, 9.3, "#22b8cf", -Math.PI / 2);
  car(6.4, 9.3, "#f5cc2e", -Math.PI / 2);
  car(9.1, -1.6, "#3b82f6", Math.PI);
  car(10.1, 0.4, "#d93c36", 0);
  car(9.1, 5.8, "#10b981", Math.PI);
  car(-0.8, 9.3, "#e67e22", Math.PI / 2, true);

  // 15. Street lamps & tiny bushes along plazas.
  for (const [lx, lz] of [
    [-3.9, -2.5],
    [-1.7, 2.5],
    [2.9, -2.5],
    [5.1, 2.5],
    [5.1, 8.6],
    [-1.7, 8.6],
    [8.5, 2.5],
  ]) {
    lamp(lx, lz);
  }

  // 16. Lush Dense Low-Poly Forest framing Back-Left, Back-Top, and Right edges!
  // Back-left forest behind the river (x = -14.2 .. -11.9).
  for (let z = -13.5; z <= 12.5; z += 1.65) {
    const x1 = -12.3 - rand() * 0.7;
    const x2 = -13.8 - rand() * 0.8;
    const idx = Math.round(z + 20);
    if (idx % 2 === 0) pine(x1, z, 1.05 + rand() * 0.45, idx);
    else leafy(x1, z, 0.95 + rand() * 0.45, idx);
    if (idx % 3 === 0) leafy(x2, z + 0.5, 1.15 + rand() * 0.4, idx + 1);
    else pine(x2, z + 0.4, 1.15 + rand() * 0.45, idx + 2);
  }
  // Back-top forest (z = -14.2 .. -11.4, x = -11 .. +12).
  for (let x = -10.5; x <= 12.0; x += 1.7) {
    const z1 = -11.6 - rand() * 0.7;
    const z2 = -13.4 - rand() * 0.9;
    const idx = Math.round(x + 20);
    if (idx % 2 === 0) leafy(x, z1, 1.0 + rand() * 0.45, idx);
    else pine(x, z1, 1.1 + rand() * 0.45, idx);
    if (idx % 3 === 0) pine(x + 0.4, z2, 1.2 + rand() * 0.4, idx + 1);
    else leafy(x + 0.3, z2, 1.1 + rand() * 0.4, idx + 2);
  }
  // Right-side forest edge (x = +11.4 .. +14.2, z = -10.5 .. +10.5).
  for (let z = -10.0; z <= 10.5; z += 1.7) {
    const x1 = 11.6 + rand() * 0.6;
    const x2 = 13.3 + rand() * 0.8;
    const idx = Math.round(z + 30);
    if (idx % 2 === 0) pine(x1, z, 0.95 + rand() * 0.45, idx);
    else leafy(x1, z, 0.95 + rand() * 0.45, idx);
    if (idx % 3 !== 0) leafy(x2, z + 0.4, 1.05 + rand() * 0.45, idx + 2);
    else pine(x2, z + 0.3, 1.1 + rand() * 0.4, idx);
  }
  // Extra lush bush & tree cluster around Observatory & front-right corner.
  leafy(9.6, 8.6, 1.1, 0);
  leafy(10.8, 7.6, 0.95, 1);
  pine(10.6, 9.8, 1.05, 0);
  leafy(-8.2, 12.2, 0.95, 3);
  pine(-10.2, 12.6, 1.1, 0);
  leafy(-2.4, -9.2, 0.85, 1);
  pine(-3.6, -10.2, 1.05, 0);

  return finish();
}

export function house(index: number) {
  const { box, round, ball, orb, finish } = kit();

  if (index === 0) {
    // 0: NEWSROOM — Grand Classic Brick-Tan & Burgundy Marquee Hall (Theatre landmark).
    box("#b89e82", 0, 0.16, 0, 3.2, 0.24, 2.7);
    box("#dfccb5", 0, 1.38, -0.1, 2.9, 2.25, 2.35);
    // Deep burgundy-brown stepped art-deco pilasters & cornice.
    box("#6e3a32", 0, 2.56, -0.1, 3.06, 0.24, 2.52);
    box("#8c5042", 0, 2.92, -0.1, 1.9, 0.52, 2.25);
    box("#6e3a32", 0, 3.22, -0.1, 2.02, 0.14, 2.36);
    for (const px of [-1.32, -0.58, 0.58, 1.32]) {
      box("#b69674", px, 1.38, 1.09, 0.22, 2.25, 0.12);
    }
    // Three tall arched classic windows with warm glow.
    for (const wx of [-0.95, 0, 0.95]) {
      box("#562c27", wx, 1.88, 1.1, 0.52, 0.78, 0.08);
      box("#ffe18a", wx, 1.88, 1.14, 0.36, 0.62, 0.05);
      round("#562c27", wx, 2.24, 1.1, 0.26, 0.08, 0.26, 8, 1, Math.PI / 2);
    }
    // Wide cantilevered Newsroom Marquee Canopy with glowing cream fascia!
    box("#5d302a", 0, 1.14, 1.38, 2.55, 0.34, 0.85);
    box("#fff4d2", 0, 1.14, 1.82, 2.42, 0.22, 0.06);
    for (let i = -4; i <= 4; i++) {
      box("#6e3a32", i * 0.24, 1.14, 1.86, 0.1, 0.12, 0.03);
    }
    // Recessed grand entrance doors & red carpet step.
    box("#492420", 0, 0.58, 1.09, 1.25, 0.92, 0.1);
    box("#d4423b", 0, 0.18, 1.46, 0.96, 0.04, 0.65);
    // Side windows & rooftop HVAC unit.
    for (const sz of [-0.55, 0.35]) {
      box(glass, -1.47, 1.65, sz, 0.05, 0.72, 0.5);
      box(glass, 1.47, 1.65, sz, 0.05, 0.72, 0.5);
    }
    box("#9ba4ae", 0.55, 3.4, -0.4, 0.54, 0.28, 0.48);
    return finish();
  }

  if (index === 1) {
    // 1: OBSERVATORY — Iconic Giant Turquoise-and-Earth Globe perched on a Red-and-White Lattice Tower!
    // Concrete octagonal pad.
    round("#adb5be", 0, 0.15, 0, 1.78, 0.22, 1.72, 8);
    round("#d8dee5", 0, 0.28, 0, 1.48, 0.08, 1.48, 8);
    // Four tapered red-and-white lattice legs.
    const legOffsets: [number, number][] = [
      [-0.78, -0.78],
      [0.78, -0.78],
      [-0.78, 0.78],
      [0.78, 0.78],
    ];
    for (const [lx, lz] of legOffsets) {
      box(
        "#d93832",
        lx * 0.72,
        1.15,
        lz * 0.72,
        0.14,
        1.95,
        0.14,
        0,
        lx > 0 ? 0.18 : -0.18,
        lz > 0 ? -0.18 : 0.18,
      );
      box(
        white,
        lx * 0.45,
        2.15,
        lz * 0.45,
        0.12,
        0.85,
        0.12,
        0,
        lx > 0 ? 0.12 : -0.12,
        lz > 0 ? -0.12 : 0.12,
      );
    }
    // Horizontal cross-ring braces.
    for (const [y, w, col] of [
      [0.85, 1.38, white],
      [1.45, 1.16, "#d93832"],
      [2.05, 0.96, white],
    ] as const) {
      box(col, 0, y, w / 2, w, 0.09, 0.09);
      box(col, 0, y, -w / 2, w, 0.09, 0.09);
      box(col, w / 2, y, 0, 0.09, 0.09, w);
      box(col, -w / 2, y, 0, 0.09, 0.09, w);
    }
    // Giant Low-Poly Earth Globe (Turquoise Ocean + Terracotta/Green Landmass Continents)!
    const gy = 3.28;
    orb("#1fc4c9", 0, gy, 0, 1.36);
    // Raised faceted landmasses on the globe.
    ball("#8b5a3c", 0.55, gy + 0.35, 0.78, 0.64, 0.54);
    ball("#45a852", 0.72, gy + 0.48, 0.72, 0.48, 0.36);
    ball("#8b5a3c", -0.68, gy - 0.12, 0.72, 0.58, 0.66);
    ball("#45a852", -0.52, gy + 0.58, -0.64, 0.66, 0.52);
    ball("#8b5a3c", 0.62, gy - 0.45, -0.68, 0.6, 0.48);
    ball("#74523c", 0.1, gy - 0.88, 0.35, 0.56, 0.42);
    // Fluffy white low-poly clouds orbiting the globe!
    const clouds: [number, number, number, number][] = [
      [1.28, gy + 0.12, 0.55, 0.28],
      [1.15, gy + 0.24, 0.78, 0.22],
      [-1.12, gy + 0.25, 0.68, 0.27],
      [-0.95, gy - 0.52, 0.85, 0.24],
      [0.35, gy - 0.42, 1.24, 0.26],
      [-0.25, gy + 0.68, 1.12, 0.24],
      [0.98, gy + 0.55, -0.82, 0.26],
      [-1.18, gy - 0.15, -0.72, 0.25],
    ];
    for (const [cx, cy, cz, cr] of clouds) {
      ball(white, cx, cy, cz, cr, cr * 0.76);
    }
    // Red-and-white Observatory telemetry spire & rings crowning the globe!
    round(white, 0, 4.92, 0, 0.24, 0.68, 0.18, 6);
    round("#d93832", 0, 5.42, 0, 0.18, 0.46, 0.12, 6);
    round(white, 0, 5.82, 0, 0.12, 0.4, 0.06, 6);
    round("#d93832", 0, 6.12, 0, 0.05, 0.32, 0.02, 6);
    round("#d93832", 0, 5.18, 0, 0.36, 0.06, 0.36, 10);
    ball("#ef4444", 0, 6.32, 0, 0.1);
    return finish();
  }

  if (index === 2) {
    // 2: COUNCIL — Crisp White & Crimson-Red Civic Hall with Rooftop Helipad Terrace!
    // Main two-wing stepped building.
    box("#edf0f4", -0.35, 1.18, -0.25, 2.25, 2.15, 2.15);
    box("#dfe4ea", 0.92, 0.76, 0.45, 1.28, 1.32, 1.55);
    // Bold crimson-red upper cornice & roof trim bands.
    box("#c82e31", -0.35, 2.28, -0.25, 2.38, 0.22, 2.28);
    box("#c82e31", 0.92, 1.44, 0.45, 1.38, 0.16, 1.65);
    // Recessed crimson-framed windows along front & side.
    for (const wx of [-1.02, -0.35, 0.32]) {
      box("#c82e31", wx, 1.58, 0.85, 0.46, 0.62, 0.06);
      box(glass, wx, 1.58, 0.88, 0.34, 0.48, 0.04);
      box("#c82e31", wx, 0.72, 0.85, 0.46, 0.62, 0.06);
      box(glass, wx, 0.72, 0.88, 0.34, 0.48, 0.04);
    }
    // Bold red architectural cross/civic emblem on the main side facade!
    box(white, -1.5, 1.35, -0.25, 0.08, 1.05, 1.05);
    box("#d12f32", -1.55, 1.35, -0.25, 0.08, 0.78, 0.26);
    box("#d12f32", -1.55, 1.35, -0.25, 0.08, 0.26, 0.78);
    // Rooftop circular helipad / solar emblem deck.
    box("#9aa3ad", -0.35, 2.41, -0.25, 1.98, 0.06, 1.88);
    round(gold, -0.35, 2.45, -0.25, 0.72, 0.03, 0.72, 16);
    round("#8e98a3", -0.35, 2.465, -0.25, 0.62, 0.03, 0.62, 16);
    // Crisp white H/Council monogram on pad.
    box(white, -0.52, 2.49, -0.25, 0.1, 0.02, 0.56);
    box(white, -0.18, 2.49, -0.25, 0.1, 0.02, 0.56);
    box(white, -0.35, 2.49, -0.25, 0.34, 0.02, 0.1);
    // Lower wing rooftop garden & AC unit.
    box("#65b532", 0.92, 1.58, 0.68, 0.82, 0.14, 0.42);
    box("#cfd6de", 0.92, 1.66, 0.05, 0.46, 0.28, 0.42);
    return finish();
  }

  if (index === 3) {
    // 3: EXCHANGE — Tall Vibrant Emerald-Green Modern Financial Services Tower!
    // Narrow sleek podium base.
    box("#1b6f32", 0, 0.55, 0, 1.65, 0.95, 1.65);
    box(glass, 0, 0.52, 0.84, 1.25, 0.72, 0.06);
    box(glass, -0.84, 0.52, 0, 0.06, 0.72, 1.25);
    // Upper cantilevered modern emerald-green tower massing!
    box("#279d44", 0, 2.65, 0, 2.38, 3.35, 2.15);
    box("#1c7d35", 0, 4.38, 0, 2.48, 0.18, 2.25);
    // Recessed vertical glass curtain bays & balcony cutouts.
    for (const by of [1.85, 2.85, 3.72]) {
      box(glass, 0, by, 1.09, 1.65, 0.56, 0.06);
      box("#165928", -1.2, by, 0.15, 0.08, 0.58, 1.38);
      box(glassLit, 1.2, by, 0, 0.06, 0.56, 1.48);
    }
    // Signature recessed corner terraces with tiny white railings.
    box("#165827", -0.85, 2.1, 0.85, 0.76, 0.68, 0.55);
    box(white, -0.85, 1.88, 1.12, 0.72, 0.08, 0.04);
    box("#165827", 0.85, 3.25, 0.85, 0.76, 0.68, 0.55);
    box(white, 0.85, 3.03, 1.12, 0.72, 0.08, 0.04);
    // Rooftop mechanical deck & crisp white/gold flag mast.
    box("#e4e9ee", -0.45, 4.64, -0.35, 0.82, 0.34, 0.74);
    box("#279d44", 0.48, 4.58, 0.32, 0.62, 0.24, 0.58);
    box(white, 0.75, 4.92, -0.65, 0.06, 0.9, 0.06);
    box(gold, 1.02, 5.18, -0.65, 0.48, 0.26, 0.04);
    return finish();
  }

  // 4: STUDIO — Bright Sky-Blue & Glass Broadcast Studio (Centerpiece landmark!).
  box("#0f85bb", 0, 0.2, 0, 2.65, 0.28, 2.25);
  box("#15a4e0", 0, 1.36, 0, 2.52, 2.08, 2.1);
  // Crisp cyan roofline frame.
  box("#25bff7", 0, 2.44, 0, 2.66, 0.16, 2.24);
  // Deep glass curtain walls with sleek horizontal blue louver ribs!
  for (const wy of [0.85, 1.65]) {
    box(glass, 0, wy, 1.07, 2.06, 0.58, 0.06);
    box(glass, -1.27, wy, 0, 0.06, 0.58, 1.68);
    box(glass, 1.27, wy, 0, 0.06, 0.58, 1.68);
    for (let r = -2; r <= 2; r++) {
      box("#23baf4", r * 0.42, wy, 1.11, 0.06, 0.58, 0.04);
    }
  }
  // Signature twin angled white sculptural facade wings (echoing the center landmark's curved book/broadcast screen!).
  box("#f2ece1", 0.58, 1.48, 1.24, 0.92, 1.82, 0.22, -0.26);
  box("#e0d6c6", 1.24, 1.48, 0.92, 0.88, 1.82, 0.22, 0.38);
  // Rooftop broadcast dish & skylight units.
  box("#d8e2ec", -0.55, 2.64, -0.35, 0.82, 0.24, 0.72);
  box(slate, 0.48, 2.86, -0.45, 0.08, 0.68, 0.08);
  round(white, 0.54, 3.12, -0.35, 0.38, 0.1, 0.14, 10, 1, -0.65);
  return finish();
}

export function citizen(i: number) {
  const { box, ball, finish } = kit();
  const coat = [
    "#eb5746",
    "#8e54cf",
    "#2e82c9",
    "#239a48",
    "#dc3e42",
    "#ea8c22",
    "#18a5df",
    "#d84b8a",
    "#6f7784",
  ][i];
  for (const x of [-0.1, 0.1]) box(slate, x, 0.16, 0, 0.135, 0.31, 0.16);
  box(coat, 0, 0.46, 0, 0.43, 0.42, 0.32);
  box("#ffc38f", 0, 0.81, 0, 0.44, 0.4, 0.39);
  box(i % 2 ? wood : slate, 0, 0.99, -0.025, 0.5, 0.17, 0.46);
  for (const x of [-0.1, 0.1]) {
    box(slate, x, 0.83, 0.205, 0.05, 0.075, 0.03);
    ball("#ffc38f", x * 2.55, 0.4, 0, 0.085);
  }
  box(coat, 0, 1.09, 0, 0.53, 0.1, 0.52);
  box(coat, 0, 1.19, 0, 0.39, 0.18, 0.38);
  return finish();
}
