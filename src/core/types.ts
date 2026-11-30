export type Vec3 = [number, number, number];

export type PinKind = 'gpio' | 'analog' | 'power' | 'ground' | 'passive' | 'signal' | 'nc';

/** Pin position is local to the component, in millimetres. y is the wire attach height. */
export interface PinDef {
  id: string;
  name: string;
  kind: PinKind;
  x: number;
  y: number;
  z: number;
  /** Supply voltage for power outputs. */
  volts?: number;
  note?: string;
}

export interface PropDef {
  key: string;
  label: string;
  type: 'select' | 'range' | 'text';
  options?: { value: string | number; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  default: string | number;
}

export type Category = 'Boards' | 'Basic' | 'Displays' | 'Sensors & actuators' | 'Infrastructure';

export interface ComponentDef {
  type: string;
  name: string;
  manufacturer?: string;
  category: Category;
  description: string;
  /** Width (x), depth (z), height (y) in mm. Nominal values; vendor variants differ. */
  size: { w: number; d: number; h: number };
  pins: PinDef[];
  /** Pin ids that are connected inside the part. */
  internal?: string[][];
  /** True when the pins can be pushed into breadboard holes. */
  seats?: boolean;
  /** Origin height when resting on the work surface. */
  restY: number;
  props?: PropDef[];
  specs?: [string, string][];
  datasheet?: string;
  isBoard?: boolean;
  /** Logic level of GPIO pins for development boards. */
  logic?: number;
  breadboardColumns?: number;
  keywords?: string;
}

export interface ComponentInstance {
  id: string;
  type: string;
  label: string;
  position: Vec3;
  /** Euler angles in degrees, applied Y * X * Z. */
  rotation: Vec3;
  props: Record<string, string | number>;
}

export interface Endpoint {
  component: string;
  pin: string;
}

export interface Wire {
  id: string;
  from: Endpoint;
  to: Endpoint;
  color: string;
}

export interface CameraState {
  target: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
}

export interface Project {
  format: 'atom-project';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  components: ComponentInstance[];
  wires: Wire[];
  /** Optional Arduino sketches, keyed by development-board component id. */
  programs?: Record<string, string>;
  camera?: CameraState;
}

export type Tool = 'select' | 'move' | 'rotate' | 'wire' | 'inspect';
export type Selection = { kind: 'component' | 'wire'; id: string } | null;

export const WIRE_COLORS: { name: string; hex: string }[] = [
  { name: 'Red', hex: '#e5484d' },
  { name: 'Black', hex: '#2b2f36' },
  { name: 'Yellow', hex: '#f5c518' },
  { name: 'Green', hex: '#30a46c' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Violet', hex: '#8b75f6' },
  { name: 'Cyan', hex: '#48d5d0' },
  { name: 'Orange', hex: '#f76b15' },
  { name: 'White', hex: '#e8eaf0' },
];
