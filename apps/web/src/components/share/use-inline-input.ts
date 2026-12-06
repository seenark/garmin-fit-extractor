import { useEffect, useMemo, useState } from "react";
import type { ShareInput } from "../../lib/share-card/model";

/** Object URL of `blob` for as long as the blob stays the same; revoked when it changes or on unmount. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const [made, setMade] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setMade({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return made && made.blob === blob ? made.url : null;
}

/**
 * The input for inline SVG that is rebuilt often: the map travels as a short object URL instead of a
 * multi-megabyte data URL. Null while that URL is still being made.
 */
export function useInlineInput(shareInput: ShareInput): ShareInput | null {
  const map = shareInput.mapImage;
  const mapUrl = useObjectUrl(map?.blob);
  return useMemo(() => {
    if (!map?.blob) return shareInput;
    return mapUrl ? { ...shareInput, mapImage: { ...map, href: mapUrl } } : null;
  }, [shareInput, map, mapUrl]);
}
