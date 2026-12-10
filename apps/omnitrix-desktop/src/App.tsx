import React from "react";
import { ChatView } from "./windows/ChatView";
import { HubView } from "./windows/HubView";
import { NotchView } from "./windows/NotchView";

export function App() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view") ?? "hub";

  if (view === "notch") return <NotchView />;
  if (view === "chat") return <ChatView />;
  return <HubView />;
}
