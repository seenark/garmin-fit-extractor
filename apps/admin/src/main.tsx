import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./admin.css";

const element = document.getElementById("app");
if (!element) throw new Error("The application root is missing.");
createRoot(element).render(<App />);
