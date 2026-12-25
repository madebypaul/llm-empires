import type { Lobby } from "./lobby.ts";
import type { MatchRoom } from "./room.ts";

export interface Env {
  MATCH: DurableObjectNamespace<MatchRoom>;
  LOBBY: DurableObjectNamespace<Lobby>;
  /** Secrets. Either key may be missing; its models are then shown as unavailable. */
  ANTHROPIC_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  /** Needed to start a match that spends the owner's API credit. */
  ARENA_PASSCODE?: string;
  /** "yes" lets anyone start model matches. Meant for local development. */
  OPEN_ARENA?: string;
  /** Questions spectators may put to models per day, across the site. */
  DAILY_QUESTIONS?: string;
  /**
   * What starts when a visitor finds nothing live: unset or "bots" for house bots, "off" for
   * nothing, or a comma list of model ids, which spends credit. It then plays to its end unwatched.
   */
  AUTOPLAY?: string;
  /** Hours of play per day, all matches together, so that visitors cannot use up the account. 12 if unset. */
  MATCH_HOURS?: string;
  /** Override endpoints, used by the tests. */
  ANTHROPIC_BASE_URL?: string;
  OPENROUTER_BASE_URL?: string;
}
