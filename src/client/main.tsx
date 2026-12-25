import "@fontsource-variable/grenze-gotisch";
import "@fontsource/alegreya-sans/latin-400.css";
import "@fontsource/alegreya-sans/latin-400-italic.css";
import "@fontsource/alegreya-sans/latin-500.css";
import "@fontsource/alegreya-sans/latin-700.css";
import "@fontsource/alegreya-sans/latin-800.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { PREVIEW, resumeLocal, saveLocal } from "./arena.ts";
import { setSampler, type Sampler, type Saved } from "./feeds.ts";

// The map draws names in the display face, so have it ready before the first frame.
const boot = () => void document.fonts.load("600 20px 'Grenze Gotisch Variable'").finally(() => createRoot(document.getElementById("root")!).render(<App />));

type Kept = { match?: Saved | null };
/** What a page hosted on claude.ai may offer. Every part of it can be missing. */
interface PageHost {
  use?: (name: "sample") => Promise<((prompt: string, opts: { signal?: AbortSignal; onText?: (t: { text: string }) => void }) => Promise<{ text: string; truncated?: boolean }>) | null>;
  hot?: { data?: Kept; snapshot?: (f: () => Kept) => void; ready?: (f: (d?: Kept) => void) => void };
}
if (PREVIEW) {
  const host = (window as { claude?: PageHost }).claude;
  void host?.use?.("sample").then((sample) => {
    if (sample) setSampler(((prompt, { signal, onText }) => sample(prompt, { signal, onText: onText && ((t) => onText(t.text)) })) satisfies Sampler);
  }, () => {});
  // A new version of the page reloads it; the match in progress carries on where it was.
  host?.hot?.snapshot?.(() => ({ match: saveLocal() }));
  const start = (d?: Kept) => { resumeLocal(d?.match); boot(); };
  if (host?.hot?.ready) host.hot.ready(start); else start(host?.hot?.data);
} else boot();
