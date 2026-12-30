/** What stopped the real map, or a picture over it, from being drawn, in words for the runner. `unsupported`: this browser cannot, so a retry is pointless. */
export class MapFailure extends Error {
  constructor(readonly kind: "map" | "unsupported", message: string) {
    super(message);
    this.name = "MapFailure";
  }
}
