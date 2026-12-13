"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Mesh, OrthographicCamera, Vector3 } from "three";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { citizens, type PublicEvent } from "@/shared/contracts";
import { citizen, house, island, sites } from "./models";

const homes = [
  [-3.15, -2.1],
  [3.36, -2.4],
  [-1, -1.9],
  [2.25, -1.25],
  [4.56, 5.13],
  [1, 4.3],
  [-1, 3.6],
  [-2.14, -0.69],
  [-2.95, 5],
];
const routes: Partial<Record<PublicEvent["type"], number>> = {
  NEWS_DISCOVERED: 0,
  RESEARCH_DONE: 1,
  PROPOSAL_CREATED: 2,
  REVIEWED: 1,
  MARKET_OPENED: 5,
  TRADE_EXECUTED: 5,
  MARKET_CLOSED: 5,
  RESOLUTION_PENDING: 6,
  MARKET_RESOLVED: 6,
};
const destinations = [
  [-5, 0.24],
  [5, 0.12],
  [0, -2.3],
  [3.1, 4.69],
  [3.97, 4.88],
  [2.88, 4.32],
  [0, 2],
  [-3.13, 4.72],
  [-2.95, 5],
];
function Resident({ i, event }: { i: number; event?: PublicEvent }) {
  const geometry = useMemo(() => citizen(i), [i]);
  const ref = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const target = useRef<Vector3 | null>(null);
  const [active, setActive] = useState(false);
  const start = useMemo(() => new Vector3(homes[i][0], 0.05, homes[i][1]), [i]);
  useEffect(() => {
    if (!event) return;
    const role = citizens.findIndex((name) => name === event.actorPublicName);
    if ((role < 0 ? routes[event.type] : role) !== i || i === 8) return;
    const [x, z] =
      event.type === "TRADE_EXECUTED" && i === 5 ? [2.3, 3.8] : destinations[i];
    target.current = new Vector3(x, 0.05, z);
    invalidate();
    const timer = setTimeout(() => setActive(true), 0);
    const end = setTimeout(() => setActive(false), 3200);
    return () => {
      clearTimeout(timer);
      clearTimeout(end);
    };
  }, [event, i, invalidate]);
  useFrame((_, dt) => {
    const m = ref.current,
      t = target.current;
    if (!m || !t) return;
    if (
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      m.position.distanceTo(t) < 0.04
    ) {
      m.position.copy(t);
      target.current = null;
    } else {
      m.position.lerp(t, 1 - Math.exp(-4 * Math.min(dt, 0.06)));
      invalidate();
    }
  });
  return (
    <mesh ref={ref} geometry={geometry} position={start} castShadow>
      <meshStandardMaterial vertexColors flatShading />
      {active && (
        <Html center position={[0, 1.65, 0]} zIndexRange={[7, 6]}>
          <span className="resident-label">{citizens[i]}</span>
        </Html>
      )}
    </mesh>
  );
}
type Props = {
  event?: PublicEvent;
  open: (index: number) => void;
  fallback: () => void;
};
type Labels = RefObject<(HTMLButtonElement | null)[]>;
function Scene({
  event,
  open,
  command,
  labels,
}: {
  event?: PublicEvent;
  open: Props["open"];
  command: { action: number };
  labels: Labels;
}) {
  const models = useMemo(
    () => [island(), ...sites.map((_, i) => house(i))],
    [],
  );
  const { get, size, invalidate } = useThree();
  const zoom = Math.min(size.width / 22.5, size.height / 17.9);
  useFrame(() => {
    const camera = get().camera;
    sites.forEach(({ x, z }, i) => {
      const label = labels.current[i];
      if (!label) return;
      const p = new Vector3(x, [4.6, 4.55, 5.35, 4.4, 4.4][i], z).project(
        camera,
      );
      label.style.left = (p.x + 1) * 50 + "%";
      label.style.top = (1 - p.y) * 50 + "%";
    });
  });
  useEffect(() => {
    const c = get().camera as OrthographicCamera;
    if (!command.action) {
      c.position.set(0, 18, 22);
      c.lookAt(0, 0, 0);
      c.updateMatrixWorld();
    }
    c.zoom = command.action
      ? Math.max(
          zoom * 0.65,
          Math.min(zoom * 3, c.zoom * (command.action > 0 ? 1.22 : 0.82)),
        )
      : zoom;
    c.updateProjectionMatrix();
    invalidate();
  }, [get, command, zoom, invalidate]);
  return (
    <>
      <hemisphereLight intensity={1.65} color="#fff4e7" groundColor="#b5a0cd" />
      <directionalLight
        position={[-9, 16, 7]}
        intensity={2.2}
        color="#ffe2ba"
        castShadow
        shadow-mapSize={[1536, 1536]}
        shadow-normalBias={0.035}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
      />
      <mesh geometry={models[0]} castShadow receiveShadow>
        <meshStandardMaterial vertexColors flatShading />
      </mesh>
      {sites.map(({ x, z, yaw, name }, i) => (
        <group key={name} position={[x, 0, z]}>
          <mesh
            rotation-y={yaw}
            geometry={models[i + 1]}
            castShadow
            receiveShadow
            onClick={(e) => {
              if (e.delta < 5) open(i);
            }}
          >
            <meshStandardMaterial vertexColors flatShading />
          </mesh>
        </group>
      ))}
      {citizens.map((name, i) => (
        <Resident key={name} i={i} event={event} />
      ))}
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping={false}
        minZoom={zoom * 0.65}
        maxZoom={zoom * 3}
        minPolarAngle={0.35}
        maxPolarAngle={1.25}
      />
    </>
  );
}
export default function Village({ event, open, fallback }: Props) {
  const [command, set] = useState({ action: 0 });
  const labels = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="world">
      <Canvas
        orthographic
        frameloop="demand"
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [0, 18, 22], near: 0.1, far: 100 }}
        gl={{ antialias: true, alpha: true }}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener("webglcontextlost", fallback, {
            once: true,
          })
        }
      >
        <Scene command={command} event={event} open={open} labels={labels} />
      </Canvas>
      {sites.map(({ name }, i) => (
        <button
          key={name}
          ref={(node) => {
            labels.current[i] = node;
          }}
          className="site-label"
          onClick={() => open(i)}
        >
          {name}
        </button>
      ))}
      <div className="lens">
        {[Plus, Minus, RotateCcw].map((Icon, i) => (
          <button
            key={i}
            aria-label={["Zoom in", "Zoom out", "Reset camera"][i]}
            onClick={() => set({ action: [1, -1, 0][i] })}
          >
            <Icon size={18} />
          </button>
        ))}
      </div>
    </div>
  );
}
