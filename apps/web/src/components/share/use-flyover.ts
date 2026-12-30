import { useEffect, useRef, useState } from "react";
import { getMapFrame } from "../../lib/runs-api";
import { findPlace, type RunPlace } from "../../lib/share-card/flyover";
import type { ShareInput } from "../../lib/share-card/model";
import { DEFAULT_SHARE_OPTIONS, type ShareStyleId } from "../../lib/share-card/options";
import { loadProvinces } from "../../lib/year-wrap/provinces-map";

/** Why this run cannot use Flyover. */
export type FlyoverBlock = "no_gps" | "outside_thailand";
export type FlyoverNotice = FlyoverBlock | "failed";
type Answer = { place: RunPlace } | { refused: FlyoverNotice };

async function ask(activityId: string, routeShape: ShareInput["routeShape"]): Promise<Answer> {
  try {
    const [response, provinces] = await Promise.all([getMapFrame(activityId), loadProvinces()]);
    if (response.status === "unavailable") {
      return { refused: response.reason === "no_gps" ? "no_gps" : response.reason === "outside_coverage" ? "outside_thailand" : "failed" };
    }
    const place = findPlace(response, routeShape, provinces);
    return place ? { place } : { refused: "outside_thailand" };
  } catch {
    return { refused: "failed" };
  }
}

interface Props {
  activityId: string;
  revisionId: string;
  routeShape: ShareInput["routeShape"];
  /** The style the runner chose, which this device remembers. */
  chosen: ShareStyleId;
  onChoose: (style: ShareStyleId) => void;
}

/**
 * Flyover on the share screen. The server is asked where the run was only once Flyover is picked or remembered, and `style` is the one the card
 * can be drawn in: a pick waits for the answer on the previous style, and a remembered Flyover this run cannot use falls back to the default.
 */
export function useFlyover({ activityId, revisionId, routeShape, chosen, onChoose }: Props) {
  const key = `${activityId}:${revisionId}`;
  const [answered, setAnswered] = useState<{ key: string; answer: Answer } | null>(null);
  const [picked, setPicked] = useState(false);
  const [notice, setNotice] = useState<FlyoverNotice | null>(null);
  const asked = useRef<string | null>(null);
  const answer = answered?.key === key ? answered.answer : null;
  const wanted = routeShape !== null && (picked || chosen === "flyover");

  useEffect(() => {
    if (!wanted || answer || asked.current === key) return;
    asked.current = key;
    void ask(activityId, routeShape).then((found) => { if (asked.current === key) setAnswered({ key, answer: found }); });
  }, [wanted, answer, key]);

  useEffect(() => {
    if (!answer) return;
    if (picked) {
      setPicked(false);
      if ("place" in answer) onChoose("flyover");
      else setNotice(answer.refused);
    } else if (chosen === "flyover" && "refused" in answer && answer.refused === "failed") setNotice("failed");
  }, [answer]);

  const refused = answer && "refused" in answer ? answer.refused : null;
  const blocked: FlyoverBlock | null = routeShape === null ? "no_gps" : refused === "failed" ? null : refused;

  return {
    style: chosen === "flyover" && (routeShape === null || refused) ? DEFAULT_SHARE_OPTIONS.style : chosen,
    /** A remembered Flyover still waiting for its answer: there is no card to show yet. */
    holding: chosen === "flyover" && routeShape !== null && !answer,
    asking: wanted && !answer,
    place: answer && "place" in answer ? answer.place : null,
    blocked,
    notice,
    dismiss: () => setNotice(null),
    choose(style: ShareStyleId) {
      setNotice(null);
      if (style !== "flyover") {
        setPicked(false);
        onChoose(style);
      } else if (answer && "place" in answer) onChoose(style);
      else {
        if (refused === "failed") {
          asked.current = null;
          setAnswered(null);
        }
        setPicked(true);
      }
    },
  };
}
