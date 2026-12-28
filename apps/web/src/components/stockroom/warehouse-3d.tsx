"use client";

import * as React from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

interface Warehouse3DProps {
  activeZone: string;
  activeBin?: string;
}

const ZONE_POSITIONS: Record<string, { x: number; z: number; color: number }> = {
  "Fast-Pick A": { x: -4.5, z: -2.2, color: 0x38bdf8 },
  "Fast-Pick B": { x: 0, z: -2.2, color: 0x818cf8 },
  "Bulk Rack C": { x: 4.5, z: -2.2, color: 0xf59e0b },
};

function buildRack(
  scene: THREE.Scene,
  x: number,
  z: number,
  accentColor: number,
  isActive: boolean
) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  // Steel uprights
  const postMat = new THREE.MeshStandardMaterial({
    color: isActive ? accentColor : 0x475569,
    metalness: 0.65,
    roughness: 0.35,
  });
  const postGeo = new THREE.BoxGeometry(0.14, 3.8, 0.14);
  for (const px of [-1.25, 1.25]) {
    for (const pz of [-0.65, 0.65]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(px, 1.9, pz);
      post.castShadow = true;
      group.add(post);
    }
  }

  // 3 horizontal steel shelf decks + stacked cargo boxes
  const shelfGeo = new THREE.BoxGeometry(2.65, 0.1, 1.45);
  const shelfMat = new THREE.MeshStandardMaterial({
    color: isActive ? 0x1e293b : 0x334155,
    metalness: 0.4,
    roughness: 0.55,
  });

  const boxColors = [0xd97706, 0xb45309, 0xe2e8f0, 0x92400e, 0x0284c7];

  for (let level = 0; level < 3; level++) {
    const sy = 0.25 + level * 1.22;
    const shelf = new THREE.Mesh(shelfGeo, shelfMat);
    shelf.position.set(0, sy, 0);
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    group.add(shelf);

    // Pallets & boxes per tier
    for (let slot = 0; slot < 3; slot++) {
      const bx = -0.8 + slot * 0.8;
      const bh = 0.55 + ((level + slot) % 2) * 0.22;
      const boxGeo = new THREE.BoxGeometry(0.62, bh, 0.85);
      const highlightThis = isActive && level === 1 && slot === 1;
      const boxMat = new THREE.MeshStandardMaterial({
        color: highlightThis ? accentColor : boxColors[(level * 3 + slot) % boxColors.length],
        emissive: highlightThis ? accentColor : 0x000000,
        emissiveIntensity: highlightThis ? 0.45 : 0,
        roughness: 0.65,
        metalness: 0.1,
      });
      const box = new THREE.Mesh(boxGeo, boxMat);
      box.position.set(bx, sy + 0.05 + bh / 2, 0);
      box.castShadow = true;
      box.receiveShadow = true;
      group.add(box);
    }
  }

  scene.add(group);
}

export function Warehouse3D({ activeZone, activeBin }: Warehouse3DProps) {
  const mountRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 640;
    const height = 360;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1220);
    scene.fog = new THREE.Fog(0x0b1220, 18, 34);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(9.5, 8.2, 10.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minDistance = 6;
    controls.maxDistance = 24;
    controls.target.set(0, 1.0, 0.6);

    // Studio lighting
    scene.add(new THREE.AmbientLight(0xcbd5e1, 0.65));
    const key = new THREE.DirectionalLight(0xffffff, 1.25);
    key.position.set(8, 14, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rim.position.set(-10, 6, -8);
    scene.add(rim);

    // Warehouse concrete slab + subtle grid
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 18),
      new THREE.MeshStandardMaterial({
        color: 0x111a2c,
        roughness: 0.9,
        metalness: 0.1,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(24, 24, 0x1e3a5f, 0x17243b);
    grid.position.y = 0.01;
    scene.add(grid);

    // Build all 3 industrial pallet racks
    for (const [name, cfg] of Object.entries(ZONE_POSITIONS)) {
      buildRack(scene, cfg.x, cfg.z, cfg.color, activeZone === name);
    }

    // Packing & Shipping Bay pad (emerald illuminated floor zone)
    const bayPad = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.08, 2.8),
      new THREE.MeshStandardMaterial({
        color: 0x064e3b,
        emissive: 0x10b981,
        emissiveIntensity: 0.25,
        roughness: 0.5,
      })
    );
    bayPad.position.set(0, 0.04, 4.2);
    bayPad.receiveShadow = true;
    scene.add(bayPad);

    // Packing table + parcel inside bay
    const table = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.9, 1.1),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.4, roughness: 0.5 })
    );
    table.position.set(0, 0.49, 4.2);
    table.castShadow = true;
    scene.add(table);

    const parcel = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.42, 0.55),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 })
    );
    parcel.position.set(0, 1.15, 4.2);
    parcel.castShadow = true;
    scene.add(parcel);

    // Animated glowing pick-path ribbon from active rack -> Packing Bay
    const target = ZONE_POSITIONS[activeZone] ?? ZONE_POSITIONS["Fast-Pick A"]!;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(target.x, 0.14, target.z + 1.0),
      new THREE.Vector3(target.x, 0.14, 1.2),
      new THREE.Vector3(0, 0.14, 2.0),
      new THREE.Vector3(0, 0.14, 3.3),
    ]);
    const pathTube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.08, 8, false),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.7,
      })
    );
    scene.add(pathTube);

    // Floating pulsing beacon above active bin
    const beacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 0),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.85,
      })
    );
    beacon.position.set(target.x, 4.4, target.z);
    scene.add(beacon);

    let frameId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      frameId = window.requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      beacon.position.y = 4.35 + Math.sin(t * 2.8) * 0.2;
      beacon.rotation.y = t * 1.4;
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 640;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      window.cancelAnimationFrame(frameId);
      controls.dispose();
      renderer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
    };
  }, [activeZone, activeBin]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#0b1220]">
      <div ref={mountRef} className="h-[360px] w-full cursor-grab active:cursor-grabbing" />
      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-lg border border-white/10 bg-slate-950/75 px-2.5 py-1 text-[10px] text-slate-200 backdrop-blur-md">
        <span className="size-2 rounded-full bg-sky-400" />
        <span>Drag to rotate · Scroll to zoom</span>
      </div>
      <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-emerald-500/30 bg-emerald-950/75 px-2.5 py-1 text-[10px] font-medium text-emerald-300 backdrop-blur-md">
        Active: {activeZone}{activeBin ? ` · ${activeBin}` : ""}
      </div>
    </div>
  );
}
