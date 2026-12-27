import { Canvas } from "@react-three/fiber";
import { type RefObject, useMemo, useSyncExternalStore } from "react";
import { PCFShadowMap } from "three";
import { applyTheme, THEMES, type ThemeName } from "../ink/theme.ts";
import type { Company } from "../sim/company.ts";
import { Belt } from "./Belt.tsx";
import { Board } from "./Board.tsx";
import { Camera, type Insets } from "./Camera.tsx";
import { Clock } from "./Clock.tsx";
import { FIELD_OF_VIEW } from "./framing.ts";
import { Light } from "./Light.tsx";
import { People } from "./People.tsx";
import { screensOf } from "./pictures.ts";
import { Room } from "./Room.tsx";
import { Screens } from "./Screens.tsx";
import { Pace, Tick } from "./Tick.tsx";

export interface SceneProps {
  company: Company;
  theme: ThemeName;
  personId: string | null;
  insets: Insets;
  /** Where the name tags are, by agent id. */
  tags: RefObject<Map<string, HTMLElement>>;
  onPick: (agentId: string | null) => void;
}

export function Scene({ company, theme, personId, insets, tags, onPick }: SceneProps) {
  useSyncExternalStore(company.subscribe, () => company.version);
  const { layout } = company;
  const screens = useMemo(() => screensOf(company, layout), [company, layout]);
  useMemo(() => applyTheme(theme), [theme]);

  return (
    <Canvas
      flat
      frameloop="never"
      dpr={[1, 2]}
      shadows={{ type: PCFShadowMap }}
      gl={{ antialias: false, powerPreference: "high-performance" }}
      camera={{ fov: FIELD_OF_VIEW, near: 1, far: 400, position: [20, 26, 28] }}
      onPointerMissed={() => onPick(null)}
    >
      <color attach="background" args={[THEMES[theme].page]} />
      <Light floor={layout.floor} />
      <Room layout={layout} />
      <Screens screens={screens} />
      <Belt travelled={() => company.belt} />
      <Board company={company} />
      <Clock />
      <People company={company} onPick={onPick} />
      <Camera company={company} floor={layout.floor} personId={personId} insets={insets} />
      <Tick company={company} tags={tags} />
      <Pace company={company} />
    </Canvas>
  );
}
