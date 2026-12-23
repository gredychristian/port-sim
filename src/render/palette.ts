// All colors of the 3D and design views in one place (GDD 7.1): realistic
// and neutral, not colorful. Grey-blue sea, olive green and dull brown
// land, grey concrete and asphalt, faded yellow or orange equipment.
// The one exception: the colors of the shipping lines (brick red, grey
// blue, dark green, grey, cream, brown) are game data in
// src/data/shipping-lines.json, because the sim and the HUD know the lines
// too. The containers get them as instance colors.
//
// Warning and selection colors stay clear on purpose: they must stand out.

/** CSS form ('#rrggbb') of a palette color, for 2D canvas drawing. */
export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** White: a material color that leaves vertex and instance colors as they are. */
export const NO_TINT = 0xffffff;

/** Sun and the soft light from all around (renderer.ts, the gallery). */
export const LIGHT = {
  sun: 0xffffff,
  sky: 0xeef4ff, // from above
  ground: 0x8a8f94, // from below
} as const;

/** Sky and fog. */
export const SKY = 0xdde3e7;
/** Sky in a storm (weather.ts). */
export const STORM_SKY = 0x646c74;
/** Rain streaks. */
export const RAIN = 0xb8c0c6;

/** Terrain in the 3D view, by height and slope (layers/terrain.ts). */
export const TERRAIN = {
  lowland: 0x6f7650, // olive green near the coast
  upland: 0x7d7158, // dull brown on hills
  steep: 0x6e6455, // bare slopes
  beach: 0xa39d86, // the wet strip just above the sea
  seabed: 0x8c8a78, // under the sea, seen only through the shallow edge
  flat: 0x9a9b98, // flattened ground under the terminal (concrete grey)
} as const;

/** Sea surface: lighter in the shallows, darker where deep. */
export const SEA = {
  shallow: 0x7f97a0,
  deep: 0x3f5868,
} as const;

/** The access road and the city roads of the map. */
export const MAP_ROAD = 0x55585b;

/** Design view: flat colors and contour lines (GDD 4.5, masterplan look). */
export const DESIGN = {
  land: 0xe6e3da,
  flat: 0xd3d2ce,
  sea: 0xc9d4da,
  road: 0x9ea1a4,
  coast: 0x4a5258,
  contour: 0xb9b3a3,
  grid: 0x2b3035,
} as const;

/** Built structures (layers/structures.ts). */
export const STRUCTURE = {
  testBox: 0xc4c1ba,
  quay: 0xb3b0a8,
  trestle: 0xbdbab3,
  yardBlock: 0x8c8f93,
  road: 0x4a4d51,
  gate: 0x6d7f91,
  truckPool: 0x5a5e63, // a lot a little lighter than the roads
  roadMark: 0xe9e8e2,
  yardLane: 0x6b6e72,
  outline: 0x2b3035,
} as const;

/**
 * The detailed structures of the 3D view (models/quay.ts, yardBlock.ts,
 * road.ts, gate.ts, structureDetails.ts), as vertex colors: grey
 * concrete, dark asphalt, faded white and faded yellow paint, black
 * rubber, dark steel. The design view keeps the flat STRUCTURE colors.
 */
export const STRUCTURE_MODEL = {
  concrete: 0xb3b0a8, // quay deck, trestle deck
  concreteLight: 0xc4c1b9, // coping, kerbs, islands
  wall: 0x9d9a92, // quay walls above the water
  wet: 0x6c6b65, // the wet band just above the sea
  pile: 0x8f8c84,
  paving: 0x8c8f93, // yard block
  lane: 0x6b6e72, // the yard's drive lane
  asphalt: 0x4a4d51,
  paint: 0xd9d8d2, // faded white markings
  yellow: 0xc4ae5f, // faded yellow lines
  rubber: 0x2a2c2e, // fenders
  steel: 0x4b5157, // fender panels, bollards, posts
  pole: 0x8a8e91, // lamp masts
  lampHead: 0x5d6670,
  lampGlass: 0xe6e2cc,
  roof: 0xd5d6d3, // gate canopy
  fascia: 0x6d7f91, // the canopy's edge band
  booth: 0xdcd9d0,
  window: 0x2a3036,
  barrier: 0xe6e5e0, // barrier arm
  barrierBand: 0x9c4f45, // muted red bands on it
} as const;

/**
 * Painted markings of a container yard (GDD 7.1.10, models/yardMarkings.ts):
 * white plus marks at the slot corners, arrows, and IMP or EXP letters, and
 * the bold orange RTG wheel tracks.
 */
export const YARD_MARK = {
  plus: 0xe6e5df,
  arrow: 0xe6e5df,
  letter: 0xe6e5df,
  wheelTrack: 0xd27a26,
  buffer: 0xd9bf4a, // the empty buffers at a yard's ends (GDD 4.3.3)
} as const;

/** Moving equipment and vehicles (layers/movers.ts). */
export const MOVER = {
  truck: 0xc09a5b, // faded orange cab
  ownerCab: 0x56718f,
  ownerChassis: 0x50555a,
  tugHull: 0x7d4a40, // dull red-brown
  tugHouse: 0xe6e5e0,
  reachStacker: 0xc09a5b,
  hmcBase: 0x5d6670,
  hmcCrane: 0xcdb15a, // faded yellow
  rtg: 0xcdb15a,
  rtgSill: 0x5d6670,
} as const;

/**
 * The detailed HMC (models/hmc.ts), as vertex colors: a grey undercarriage
 * and outriggers, a faded yellow superstructure, tower, and boom, a dark
 * grey counterweight, a light cabin with dark windows, a faded orange
 * spreader.
 */
export const HMC = {
  chassis: 0x5d6670,
  pad: 0x40464c,
  tyre: 0x2a2c2e,
  rim: 0x85898c,
  body: 0xcdb15a, // faded yellow
  bodyDark: 0xa88f45, // the same in shade: the slewing ring, the boom lacing
  counterweight: 0x4b5157,
  cabin: 0xdcd9d0,
  window: 0x2a3036,
  rope: 0x2b2e31,
  spreader: 0xc09a5b, // faded orange
  headblock: 0x5d6670,
} as const;

/**
 * The detailed RTG (models/rtg.ts), as vertex colors: a faded yellow
 * gantry (legs, girders), grey sills and wheel bogies, black tyres, a grey
 * trolley, a light cabin with dark windows, a dark engine house, a faded
 * orange spreader.
 */
export const RTG = {
  frame: 0xcdb15a, // faded yellow
  frameDark: 0xa88f45, // the same in shade: braces, rails
  sill: 0x5d6670,
  tyre: 0x2a2c2e,
  rim: 0x85898c,
  trolley: 0x6b737b,
  cabin: 0xdcd9d0,
  window: 0x2a3036,
  engine: 0x4b5157,
  rope: 0x2b2e31,
  spreader: 0xc09a5b, // faded orange
  headblock: 0x5d6670,
} as const;

/**
 * The detailed reach stacker (models/reachStacker.ts), as vertex colors:
 * a faded orange body and boom, a grey frame and counterweight, black
 * tyres, a light cab with dark windows, steel cylinders, a faded yellow
 * spreader.
 */
export const REACH_STACKER = {
  body: 0xc09a5b, // faded orange
  bodyDark: 0x9c7c48, // the same in shade: the inner boom, the fenders
  frame: 0x50555a,
  counterweight: 0x4b5157,
  tyre: 0x2a2c2e,
  rim: 0x85898c,
  cab: 0xdcd9d0,
  window: 0x2a3036,
  cylinder: 0xa7abae, // polished steel
  head: 0x5d6670,
  spreader: 0xcdb15a, // faded yellow
  beacon: 0xc8843a, // the amber light on the cab roof
  lamp: 0xd6d2c2, // work lamps
} as const;

/**
 * The detailed trucks (models/truck.ts, layers/trucks.ts). The cab and
 * hood are white in the model and take an instance color: the terminal's
 * own faded orange for its trucks, one of the dull colors of `external`
 * for the cargo owners' trucks (picked by truck id). The rest are vertex
 * colors: a dark frame and chassis, black tyres, grey rims, an aluminium
 * fuel tank, dark windows, muted lamps.
 */
export const TRUCK = {
  terminal: 0xc09a5b, // faded orange, like the terminal's other equipment
  external: [
    0xd6d4cc, // off-white
    0x5f6f80, // dull blue
    0x7c4c44, // dull red
    0x5c6854, // dull green
    0xb3a88f, // beige
    0x6d7176, // grey
    0x86704f, // ochre brown
  ],
  paint: 0xffffff, // takes the instance color as it is
  roof: 0xe9e9e9, // the same paint a little darker
  frame: 0x33373b,
  bumper: 0x44484c,
  grille: 0x26292c,
  window: 0x2a3036,
  lamp: 0xd6d2c2,
  tailLamp: 0x7a3c35,
  tyre: 0x262829,
  rim: 0x8a8e92,
  tank: 0xa7abae, // aluminium
  exhaust: 0x3a3d40,
  fifthWheel: 0x2d3034,
  chassis: 0x4b5055,
  chassisDark: 0x363a3e,
  twistlock: 0x8f8a7e,
  mudflap: 0x222425,
} as const;

/**
 * The detailed tugboat (models/tugboat.ts), as vertex colors: a dull
 * red-brown hull with dark antifouling below the waterline, a worn grey
 * deck, a white deckhouse and wheelhouse with dark windows, black rubber
 * fenders and tyres, a faded yellow towing post.
 */
export const TUG = {
  topside: 0x7d4a40, // dull red-brown, like MOVER.tugHull
  bottom: 0x3f3634, // antifouling below the waterline
  bulwarkInside: 0xb9b6ae,
  deck: 0x5f625e, // worn grey steel deck
  house: 0xe6e5e0,
  roof: 0xcfccc4,
  window: 0x2a3036,
  rubber: 0x262829,
  tyre: 0x2e3032,
  mast: 0xd8d5cd,
  exhaust: 0xd8d5cd,
  exhaustTop: 0x2f3134,
  towingPost: 0xc2a85a, // faded yellow
  winch: 0x4b5157,
  bollard: 0x3a3d40,
} as const;

/** Ships (layers/ships.ts): the plain stand-in of a class without a detailed model. */
export const SHIP = {
  hull: 0x4e3532, // dark red-brown
  house: 0xe8e7e2,
  cargo: 0x8a8f94, // line color unknown
} as const;

/**
 * The detailed feeder (models/feederShip.ts), as vertex colors: a dark
 * grey-blue hull above the waterline, dull red antifouling below it, worn
 * green-grey decks, grey hatch covers, a white deckhouse with dark windows.
 */
export const FEEDER = {
  topside: 0x39434c, // hull above the waterline
  bottom: 0x6a3a31, // antifouling below it
  deck: 0x67705f, // worn green-grey deck paint
  holdWall: 0x5b6167, // inside the holds, the coamings
  holdFloor: 0x4a4e52,
  cellGuide: 0x8a8d8f,
  hatch: 0x6f777e,
  hatchSeam: 0x3d4247,
  house: 0xe6e5e0,
  window: 0x2a3036,
  funnel: 0xd8d5cd,
  funnelTop: 0x2f3134,
  mast: 0xcfccc4,
} as const;

/** Containers whose line is not known. */
export const CONTAINER_FALLBACK = 0x888888;

/**
 * Brightness of the parts of a container model (models/container.ts), as
 * vertex colors. The line color (instance color) is multiplied with them,
 * so white keeps the line color and grey darkens it. Without textures this
 * is what makes the frame, the corner castings, and the doors readable.
 */
export const CONTAINER_SHADE = {
  panel: 0xffffff, // corrugated walls, roof, doors
  frame: 0xdedede, // corner posts and rails
  casting: 0xa8a8a8, // corner castings, worn darker
  lockBar: 0xc4c4c4, // lock bars and their handles
  gap: 0x4a4a4a, // the dark seam between the doors
  far: 0xf4f4f4, // the far model (LOD1), a bit darker than the walls
} as const;

/** Marks that must stand out. */
export const MARK = {
  selected: 0xe08a00,
  highlight: 0xf2c14e, // selected container or ship
  demolish: 0xe0a49d,
  demolishOutline: 0xc0392b,
  ok: 0x2f7de1,
  problem: 0xd64541,
  snapGuide: 0xd63384,
  quayFront: 0x1d5fb4,
  warning: 0xe67e22, // warning sign: no road, quay out of reach (layers/pathMarks.ts)
  snap: 0x1d5fb4, // snap ring of the design mode
  symbol: 0xffffff, // the white inside of the marks
  symbolOutline: 0x2b3035,
} as const;

/** The tutorial's example in the design view (layers/tutorialExample.ts): the UI accent color. */
export const TUTORIAL = {
  example: 0x2f6fde, // dashed outline, see-through fill, numbered points (theme.css --accent)
  number: 0xffffff, // the number on a point
} as const;

/** The asset gallery (?gallery, render/gallery.ts). */
export const GALLERY = {
  background: 0xdde3e7,
  ground: 0xc9c9c4,
  grid: 0x9a9b98, // 1 m lines
  gridMajor: 0x5d6670, // 10 m lines
} as const;
