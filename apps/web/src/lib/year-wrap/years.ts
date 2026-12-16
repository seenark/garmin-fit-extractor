import { getSummary, type SummaryRow } from "../summary-card/summary-api";
import { sharedGet } from "../prefetch";
import { responseOrError } from "../runs-api";

/** Rows of one calendar year, from the summary endpoint (ready runs plus legacy summaries, by local date). */
export async function getYearRows(year: number): Promise<SummaryRow[]> {
  return (await getSummary(`${year}-01-01`, `${year}-12-31`)).items;
}

/** Calendar years that hold at least one run, newest first, from one small request. */
export async function listRunYears(): Promise<number[]> {
  const response = await responseOrError(await sharedGet("/api/v2/runs/years", { credentials: "same-origin", cache: "no-store" }));
  const body = (await response.json()) as { years?: unknown };
  if (!Array.isArray(body.years) || !body.years.every(Number.isInteger)) throw new Error("Unexpected years response");
  return body.years as number[];
}
