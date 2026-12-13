"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Group, Mesh, OrthographicCamera, Vector3 } from "three";
import { Minus, Play, Plus, RotateCcw } from "lucide-react";
import { citizens, type PublicEvent } from "@/shared/contracts";
import { citizen, house, island, sites } from "./models";
import {
  AMBIENT_SCENES,
  CITIZEN_COLORS,
  CITIZEN_HOMES,
  CITIZEN_ROLES,
  choreographEvent,
  findSidewalkPath,
  selectInitialReplay,
  type DirectedScene,
  type Point2,
} from "./director";

const GROUND_Y = 0.13;
const WALK_SPEED = 3.6;

function lerpAngle(current: number, target: number, alpha: number) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function SignalFX({
  scene,
  positions,
}: {
  scene: DirectedScene | null;
  positions: RefObject<Vector3[]>;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const orbs = useRef<(Mesh | null)[]>([]);
  const actorRing = useRef<Mesh>(null);
  const partnerRing = useRef<Mesh>(null);
  const clock = useRef(0);

  useEffect(() => {
    clock.current = 0;
    if (!scene) return;
    invalidate();
    if (reducedMotion()) return;
    // Steady 20fps pulse tick keeps software WebGL fast while smoothly driving signal arcs.
    const id = setInterval(() => invalidate(), 50);
    return () => clearInterval(id);
  }, [scene, invalidate]);

  useFrame((_, dt) => {
    if (!scene) return;
    const reduced = reducedMotion();
    const step = Math.min(dt, 0.08);
    clock.current += step;
    const t = clock.current;

    const from = positions.current[scene.actorIndex];
    const to =
      scene.partnerIndex !== null
        ? positions.current[scene.partnerIndex]
        : null;

    if (actorRing.current && from) {
      actorRing.current.position.set(from.x, GROUND_Y + 0.03, from.z);
      const pulse = reduced ? 1 : 0.88 + ((t * 1.15) % 1) * 0.72;
      actorRing.current.scale.set(pulse, pulse, 1);
    }
    if (partnerRing.current && to) {
      partnerRing.current.position.set(to.x, GROUND_Y + 0.03, to.z);
      const pulse = reduced ? 0.92 : 0.82 + Math.sin(t * 4) * 0.12;
      partnerRing.current.scale.set(pulse, pulse, 1);
    }

    if (from && to) {
      const dist = Math.hypot(to.x - from.x, to.z - from.z);
      const arcHeight = Math.min(3.4, Math.max(1.25, dist * 0.34));
      for (let k = 0; k < 6; k++) {
        const mesh = orbs.current[k];
        if (!mesh) continue;
        const u = reduced
          ? (k + 0.5) / 6
          : (k / 6 + t * 0.65) % 1;
        const x = from.x + (to.x - from.x) * u;
        const z = from.z + (to.z - from.z) * u;
        const y = 1.55 + 4 * u * (1 - u) * arcHeight;
        mesh.position.set(x, y, z);
        const s = 0.08 + Math.sin(u * Math.PI) * 0.09;
        mesh.scale.setScalar(s);
        mesh.rotation.y = t * 2.5 + k;
      }
    }
  });

  if (!scene) return null;

  return (
    <group>
      <mesh ref={actorRing} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.38, 0.56, 20]} />
        <meshBasicMaterial color={scene.accent} transparent opacity={0.85} />
      </mesh>
      {scene.partnerIndex !== null && (
        <>
          <mesh ref={partnerRing} rotation-x={-Math.PI / 2}>
            <ringGeometry args={[0.32, 0.45, 20]} />
            <meshBasicMaterial
              color={scene.accent}
              transparent
              opacity={0.55}
            />
          </mesh>
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <mesh
              key={k}
              ref={(node) => {
                orbs.current[k] = node;
              }}
            >
              <octahedronGeometry args={[1, 0]} />
              <meshBasicMaterial color={scene.accent} />
            </mesh>
          ))}
        </>
      )}
    </group>
  );
}

function Resident({
  i,
  scene,
  showReply,
  selected,
  onSelect,
  positions,
}: {
  i: number;
  scene: DirectedScene | null;
  showReply: boolean;
  selected: boolean;
  onSelect: (index: number) => void;
  positions: RefObject<Vector3[]>;
}) {
  const geometry = useMemo(() => citizen(i), [i]);
  const groupRef = useRef<Group>(null);
  const bodyRef = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const pathRef = useRef<Point2[]>([]);
  const phaseRef = useRef(i * 1.1);
  const start = useMemo(
    () => new Vector3(CITIZEN_HOMES[i][0], GROUND_Y, CITIZEN_HOMES[i][1]),
    [i],
  );

  const isActor = scene?.actorIndex === i && i !== 8;
  const isPartner = scene?.partnerIndex === i && i !== 8;
  const targetPoint = isActor
    ? scene!.actorTarget
    : isPartner
      ? scene!.partnerTarget
      : null;

  useEffect(() => {
    const pos = positions.current[i];
    if (!targetPoint || !pos) return;
    const waypoints = findSidewalkPath([pos.x, pos.z], targetPoint);
    if (reducedMotion()) {
      const end = waypoints[waypoints.length - 1];
      pos.set(end[0], GROUND_Y, end[1]);
      if (groupRef.current) {
        groupRef.current.position.copy(pos);
      }
      pathRef.current = [];
    } else {
      pathRef.current = waypoints;
    }
    invalidate();
  }, [i, targetPoint, scene?.id, positions, invalidate]);

  useFrame((_, dt) => {
    const g = groupRef.current;
    const body = bodyRef.current;
    if (!g || !body) return;
    const step = Math.min(dt, 0.05);
    const reduced = reducedMotion();

    // Sentinel (index 8) stays strictly inactive.
    if (i === 8) return;

    const queue = pathRef.current;
    if (queue.length > 0) {
      const [tx, tz] = queue[0];
      const dx = tx - g.position.x;
      const dz = tz - g.position.z;
      const dist = Math.hypot(dx, dz);
      const maxStep = WALK_SPEED * step;

      if (reduced || dist <= maxStep) {
        g.position.x = tx;
        g.position.z = tz;
        queue.shift();
      } else {
        g.position.x += (dx / dist) * maxStep;
        g.position.z += (dz / dist) * maxStep;
      }

      if (dist > 0.01) {
        const heading = Math.atan2(dx, dz);
        g.rotation.y = reduced
          ? heading
          : lerpAngle(g.rotation.y, heading, 1 - Math.exp(-12 * step));
      }

      phaseRef.current += step * 13;
      body.position.y = reduced
        ? 0
        : Math.abs(Math.sin(phaseRef.current)) * 0.16;
      body.rotation.z = reduced ? 0 : Math.sin(phaseRef.current) * 0.12;
      body.rotation.x = 0;

      positions.current[i].set(g.position.x, GROUND_Y, g.position.z);
      invalidate();
      return;
    }

    // Arrived at waypoint: face conversation partner & animate speaking/listening gestures.
    if (isActor || isPartner) {
      const otherIdx = isActor ? scene?.partnerIndex : scene?.actorIndex;
      const otherPos =
        otherIdx !== null && otherIdx !== undefined
          ? positions.current[otherIdx]
          : null;
      const desiredYaw =
        otherPos &&
        Math.hypot(otherPos.x - g.position.x, otherPos.z - g.position.z) > 0.1
          ? Math.atan2(otherPos.x - g.position.x, otherPos.z - g.position.z)
          : Math.PI / 4;

      g.rotation.y = reduced
        ? desiredYaw
        : lerpAngle(g.rotation.y, desiredYaw, 1 - Math.exp(-9 * step));

      phaseRef.current += step * (isActor ? 8.5 : 5.5);
      if (reduced) {
        body.position.y = 0;
        body.rotation.set(0, 0, 0);
      } else if (isActor) {
        body.position.y = Math.abs(Math.sin(phaseRef.current * 0.6)) * 0.09;
        body.rotation.x = Math.sin(phaseRef.current) * 0.11;
        body.rotation.z = Math.sin(phaseRef.current * 0.5) * 0.04;
      } else {
        body.position.y = Math.abs(Math.sin(phaseRef.current * 0.5)) * 0.04;
        body.rotation.x = Math.sin(phaseRef.current) * 0.07;
        body.rotation.z = 0;
      }
      positions.current[i].set(g.position.x, GROUND_Y, g.position.z);
      return;
    }

    // Smoothly settle body posture back to neutral when idle.
    if (
      Math.abs(body.position.y) > 0.004 ||
      Math.abs(body.rotation.x) > 0.004 ||
      Math.abs(body.rotation.z) > 0.004
    ) {
      body.position.y *= 0.8;
      body.rotation.x *= 0.8;
      body.rotation.z *= 0.8;
      invalidate();
    } else {
      body.position.y = 0;
      body.rotation.set(0, 0, 0);
    }
  });

  const bubbleText = isActor
    ? scene?.actorLine
    : isPartner && showReply
      ? scene?.partnerLine
      : null;

  return (
    <group ref={groupRef} position={start}>
      <mesh
        ref={bodyRef}
        geometry={geometry}
        castShadow
        onClick={(e) => {
          if (e.delta < 5) {
            e.stopPropagation();
            onSelect(i);
          }
        }}
      >
        <meshStandardMaterial vertexColors flatShading />
      </mesh>
      {bubbleText && (
        <Html
          center
          position={[0, 1.9, 0]}
          zIndexRange={[7, 6]}
          style={{ pointerEvents: "none" }}
        >
          <div
            className={isActor ? "chat-bubble speaker" : "chat-bubble reply"}
            style={{ borderColor: scene?.accent ?? "#ffbf55" }}
          >
            <span className="chat-head">
              <i style={{ background: CITIZEN_COLORS[i] }} />
              <b>{citizens[i]}</b>
              {isActor && <em className="talk-dots" aria-hidden />}
            </span>
            <span>{bubbleText}</span>
          </div>
        </Html>
      )}
      {!bubbleText && (isActor || isPartner || selected) && (
        <Html
          center
          position={[0, 1.72, 0]}
          zIndexRange={[7, 6]}
          style={{ pointerEvents: "none" }}
        >
          <span className="resident-label">
            {citizens[i]}
            {selected ? " · " + CITIZEN_ROLES[i] : ""}
          </span>
        </Html>
      )}
    </group>
  );
}

type Props = {
  event?: PublicEvent;
  events?: PublicEvent[];
  open: (index: number) => void;
  fallback: () => void;
};
type Labels = RefObject<(HTMLButtonElement | null)[]>;

function Scene({
  scene,
  showReply,
  selected,
  onSelect,
  open,
  command,
  labels,
}: {
  scene: DirectedScene | null;
  showReply: boolean;
  selected: number | null;
  onSelect: (index: number) => void;
  open: Props["open"];
  command: { action: number };
  labels: Labels;
}) {
  const models = useMemo(
    () => [island(), ...sites.map((_, i) => house(i))],
    [],
  );
  const positions = useRef<Vector3[]>(
    CITIZEN_HOMES.map(([x, z]) => new Vector3(x, GROUND_Y, z)),
  );
  const { get, size, invalidate } = useThree();
  const zoom = Math.min(size.width / 26.8, size.height / 18.2);

  useFrame(() => {
    const camera = get().camera;
    sites.forEach(({ x, z, labelY }, i) => {
      const label = labels.current[i];
      if (!label) return;
      const p = new Vector3(x, labelY, z).project(camera);
      label.style.left = (p.x + 1) * 50 + "%";
      label.style.top = (1 - p.y) * 50 + "%";
    });
  });

  useEffect(() => {
    const c = get().camera as OrthographicCamera;
    if (!command.action) {
      c.position.set(20, 17, 20);
      c.lookAt(0, 0.4, 0);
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
      <hemisphereLight intensity={1.55} color="#effbff" groundColor="#88a86a" />
      <directionalLight
        position={[-12, 24, 14]}
        intensity={2.1}
        color="#fff9e8"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-normalBias={0.04}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-camera-far={70}
      />
      <directionalLight
        position={[16, 10, -8]}
        intensity={0.45}
        color="#cfeffd"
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
      <SignalFX scene={scene} positions={positions} />
      {citizens.map((name, i) => (
        <Resident
          key={name}
          i={i}
          scene={scene}
          showReply={showReply}
          selected={selected === i}
          onSelect={onSelect}
          positions={positions}
        />
      ))}
      <OrbitControls
        makeDefault
        target={[0, 0.4, 0]}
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

export default function Village({ event, events, open, fallback }: Props) {
  const [command, set] = useState({ action: 0 });
  const [queue, setQueue] = useState<DirectedScene[]>([]);
  const [ambientIdx, setAmbientIdx] = useState(-1);
  const [showReply, setShowReply] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const labels = useRef<(HTMLButtonElement | null)[]>([]);
  const lastSeenRef = useRef<bigint>(BigInt(0));
  const initializedRef = useRef(false);

  const list = useMemo(
    () => (events?.length ? events : event ? [event] : []),
    [events, event],
  );
  const resolvedEvent = useMemo(
    () => list.findLast((e) => e.type === "MARKET_RESOLVED") ?? null,
    [list],
  );

  // Queue initial committed choreography once; never let VISITOR_JOINED interrupt an active story or resolution.
  useEffect(() => {
    if (!list.length) return;
    const latestId = BigInt(list[list.length - 1].id);
    if (!initializedRef.current) {
      initializedRef.current = true;
      lastSeenRef.current = latestId;
      const initial = selectInitialReplay(list).map(choreographEvent);
      queueMicrotask(() => setQueue(initial));
      return;
    }
    if (latestId <= lastSeenRef.current) return;
    const incoming = list.filter((e) => BigInt(e.id) > lastSeenRef.current);
    lastSeenRef.current = latestId;
    const major = incoming.filter((e) => e.type !== "VISITOR_JOINED");
    if (major.length) {
      const next = major.slice(-3).map(choreographEvent);
      queueMicrotask(() => {
        setAmbientIdx(-1);
        setShowReply(false);
        setQueue(next);
      });
    } else if (!resolvedEvent) {
      const welcome = choreographEvent(incoming[incoming.length - 1]);
      queueMicrotask(() => {
        setQueue((prev) => (prev.length ? prev : [welcome]));
      });
    }
  }, [list, resolvedEvent]);

  const pinnedResolved = useMemo(
    () => (resolvedEvent ? choreographEvent(resolvedEvent) : null),
    [resolvedEvent],
  );
  const activeScene =
    queue[0] ??
    pinnedResolved ??
    (ambientIdx >= 0 ? AMBIENT_SCENES[ambientIdx % AMBIENT_SCENES.length] : null);

  // Advance committed queue, or gently cycle decorative ambient town chats once idle.
  useEffect(() => {
    if (queue.length > 0) {
      const current = queue[0];
      const replyTimer = setTimeout(() => setShowReply(true), 550);
      const doneTimer = setTimeout(() => {
        setShowReply(false);
        setQueue((prev) => prev.slice(1));
      }, current.durationMs);
      return () => {
        clearTimeout(replyTimer);
        clearTimeout(doneTimer);
      };
    }
    if (pinnedResolved) {
      const replyTimer = setTimeout(() => setShowReply(true), 550);
      return () => clearTimeout(replyTimer);
    }
    if (!initializedRef.current) return;
    if (ambientIdx < 0) {
      const idleTimer = setTimeout(() => {
        if (!reducedMotion()) setAmbientIdx(0);
      }, 2200);
      return () => clearTimeout(idleTimer);
    }
    const replyTimer = setTimeout(() => setShowReply(true), 700);
    const nextTimer = setTimeout(() => {
      setShowReply(false);
      setAmbientIdx((n) => (n + 1) % AMBIENT_SCENES.length);
    }, AMBIENT_SCENES[ambientIdx % AMBIENT_SCENES.length].durationMs);
    return () => {
      clearTimeout(replyTimer);
      clearTimeout(nextTimer);
    };
  }, [queue, pinnedResolved, ambientIdx]);

  const handleSelect = useCallback((index: number) => {
    setSelected(index);
  }, []);

  useEffect(() => {
    if (selected === null) return;
    const timer = setTimeout(() => setSelected(null), 3200);
    return () => clearTimeout(timer);
  }, [selected]);

  const replayEpisode = useCallback(() => {
    if (!list.length) return;
    const story = list
      .filter((e) => e.type !== "VISITOR_JOINED")
      .slice(-7)
      .map(choreographEvent);
    if (story.length) {
      setAmbientIdx(-1);
      setShowReply(false);
      setQueue(story);
    }
  }, [list]);

  return (
    <div className="world">
      <Canvas
        orthographic
        frameloop="demand"
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [20, 17, 20], near: 0.1, far: 140 }}
        gl={{ antialias: true, alpha: true }}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener("webglcontextlost", fallback, {
            once: true,
          })
        }
      >
        <Scene
          command={command}
          scene={activeScene}
          showReply={showReply}
          selected={selected}
          onSelect={handleSelect}
          open={open}
          labels={labels}
        />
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
      {activeScene && !activeScene.decorative && (
        <div className="director-bar" aria-live="polite">
          <i style={{ background: activeScene.accent }} aria-hidden />
          <strong>
            {citizens[activeScene.actorIndex]}
            {activeScene.partnerIndex !== null
              ? " → " + citizens[activeScene.partnerIndex]
              : ""}
          </strong>
          <span>{activeScene.caption}</span>
        </div>
      )}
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
        <button
          aria-label="Replay episode"
          title="Replay episode"
          onClick={replayEpisode}
        >
          <Play size={18} />
        </button>
      </div>
    </div>
  );
}
