/** One accepted GPS point of a run. Short keys keep saved tracks small. */
export interface TrackPoint {
  lat: number;
  lng: number;
  /** Active running time in ms (pauses excluded) when the point was taken. */
  t: number;
  /** Total distance in metres up to this point. */
  d: number;
  /** Starts a new stretch: not joined to the previous point (after a pause). */
  brk?: true;
  /** GPS was silent before this point; the distance to it is a straight line. */
  gap?: true;
}

export interface Split {
  /** Metres covered: 1000, or less for the last one. */
  distanceM: number;
  durationMs: number;
}

/** What the lists and charts need. The points are stored separately. */
export interface Run {
  id: string;
  /** Epoch ms. */
  startedAt: number;
  durationMs: number;
  distanceM: number;
  splits: Split[];
  /** Fastest continuous kilometre, or null for runs under 1 km. */
  bestKmMs: number | null;
  hasGap: boolean;
}

/** The run in progress, saved regularly so that a closed tab loses nothing. */
export interface Draft {
  id: string;
  startedAt: number;
  activeMs: number;
  points: TrackPoint[];
}
