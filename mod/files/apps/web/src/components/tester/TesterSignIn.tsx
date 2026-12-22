import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { ServerBrowserSurface } from "~/browser/ServerBrowserSurface";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Screen } from "./parts";

/** The person signs in to their own app here; Tester keeps the session, never the password. */
export function TesterSignIn(props: {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  readonly visible: boolean;
  readonly busy: boolean;
  readonly notice: ReactNode;
  readonly suggestedName: string;
  readonly onCancel: () => void;
  readonly onSave: (name: string) => Promise<void>;
}) {
  const gt = useGT();
  const [name, setName] = useState(props.suggestedName);
  return (
    <Screen
      fill
      notice={props.notice}
      footer={
        <>
          <Button variant="ghost" onClick={props.onCancel}>
            {gt("Cancel")}
          </Button>
          <span className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
            <Input
              className="w-44"
              aria-label={gt("Name for this sign-in")}
              placeholder={gt("Name, like Admin")}
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              disabled={props.busy || !name.trim()}
              onClick={() => void props.onSave(name.trim())}
            >
              {gt("Save and continue")}
            </Button>
          </span>
        </>
      }
    >
      <div className="shrink-0 px-4 py-3">
        <h3 className="font-semibold text-foreground text-lg">{gt("Sign in to your app")}</h3>
        <p className="text-muted-foreground text-sm">
          {gt("Take control below and sign in as usual. No AI is watching.")}
        </p>
      </div>
      <div className="min-h-0 flex-1 px-4 pb-3">
        <ServerBrowserSurface
          environmentId={props.threadRef.environmentId}
          threadId={props.threadRef.threadId}
          tabId={props.tabId}
          visible={props.visible}
          followSize={false}
          controlPosition="bottom"
          className="size-full rounded-md border border-border"
        />
      </div>
    </Screen>
  );
}
