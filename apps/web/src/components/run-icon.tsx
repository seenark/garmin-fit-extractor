import { PatternTile } from "./pattern-tile";
import type { RunIconFields } from "../lib/shoes-api";

/**
 * The icon of a Run Activity: the run's own route over its Run Type's softened paper-cut pattern and colour.
 * Without a route (treadmill, no GPS, not backfilled yet) the pattern shows at full strength; without a Run Type it wears neutral paper.
 * Fixed size, no request: it draws from fields the list already carries.
 */
export function RunIcon({ run, size }: { run: RunIconFields; size?: "lg" }) {
  return <PatternTile className="run-icon" testId="run-icon" pattern={run.runTypePattern} color={run.runTypeColor} route={run.iconRoute} size={size} />;
}
