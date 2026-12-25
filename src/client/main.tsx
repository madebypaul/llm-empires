import "@fontsource-variable/grenze-gotisch";
import "@fontsource/alegreya-sans/latin-400.css";
import "@fontsource/alegreya-sans/latin-400-italic.css";
import "@fontsource/alegreya-sans/latin-500.css";
import "@fontsource/alegreya-sans/latin-700.css";
import "@fontsource/alegreya-sans/latin-800.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

// The map draws names in the display face, so have it ready before the first frame.
void document.fonts.load("600 20px 'Grenze Gotisch Variable'").finally(() => createRoot(document.getElementById("root")!).render(<App />));
