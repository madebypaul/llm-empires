import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { go, href, keep, localMatch, usePath } from "./arena.ts";
import { SocketFeed } from "./feeds.ts";
import { MatchPage } from "./match/MatchPage.tsx";
import { Arena } from "./pages/Arena.tsx";
import { NewMatch } from "./pages/NewMatch.tsx";
import { Rulebook } from "./pages/Rulebook.tsx";
import { Standings } from "./pages/Standings.tsx";
import { MatchStore } from "./store.ts";

const LINKS: [string, string][] = [["/", "Arena"], ["/new", "New match"], ["/standings", "Standings"], ["/rules", "Rulebook"]];

export function App() {
  const path = usePath();
  const id = /^\/m\/([a-z0-9]{10})$/.exec(path)?.[1];
  if (id) return <Remote key={id} id={id} />;
  if (path === "/local") return <Local />;
  const nav = (to: string) => (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(to); };
  return (
    <>
      <header className="top">
        <a className="wordmark" href={href("/")} onClick={nav("/")}>LLM Empires</a>
        <nav aria-label="Main">{LINKS.map(([to, label]) => <a key={to} href={href(to)} aria-current={path === to ? "page" : undefined} onClick={nav(to)}>{label}</a>)}</nav>
      </header>
      {path === "/new" ? <NewMatch /> : path === "/rules" ? <Rulebook /> : path === "/standings" ? <Standings /> : <Arena />}
    </>
  );
}

function Local() {
  const [store] = useState(localMatch);
  useEffect(() => { if (!store) go("/new"); }, [store]);
  return store ? <MatchPage store={store} leave={() => go("/")} /> : null;
}

function Remote({ id }: { id: string }) {
  const keys = useMemo(() => {
    const invited = new URLSearchParams(location.search).get("key");
    if (invited) { keep.set(id, [invited]); history.replaceState(null, "", location.pathname); }
    return keep.get(id).filter(Boolean);
  }, [id]);
  const store = useMemo(() => new MatchStore(new SocketFeed(id, keys)), [id, keys]), invites = useMemo(() => keep.invites(id).map((k) => `${location.origin}/m/${id}?key=${k}`), [id]);
  return <MatchPage store={store} leave={() => go("/")} invites={invites} />;
}
