"use client";

import { CopyBlock } from "@/components/CopyBlock";
import { InstallShellPicker } from "@/components/InstallShellPicker";
import {
  HARNESSES,
  type HarnessID,
  type InstallScope,
  defaultInstallShell,
  harness,
  installCommand,
  routerOrigin,
} from "@/lib/installCommands";
import { Text } from "@/shared/components/atoms/Text";
import { Button } from "@/shared/components/molecules/Button";
import { Appearance } from "@/shared/components/types";

import { GitBranch, User } from "lucide-react";

import { useState } from "react";

const SCOPES: { value: InstallScope; label: string; icon: typeof User }[] = [
  { value: "user", label: "Personal", icon: User },
  { value: "project", label: "This project", icon: GitBranch },
];

export function InstallCommandPicker() {
  const [harnessID, setHarnessID] = useState<HarnessID>("claude");
  const [scope, setScope] = useState<InstallScope>("user");
  const [shell, setShell] = useState(defaultInstallShell);
  const origin = routerOrigin();
  const selected = harness(harnessID);

  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label="Harness" className="flex flex-wrap gap-2">
        {HARNESSES.map(h => (
          <Button
            key={h.id}
            type="button"
            role="tab"
            aria-selected={harnessID === h.id}
            size="sm"
            appearance={harnessID === h.id ? Appearance.Tinted : Appearance.Hollow}
            className={
              harnessID === h.id
                ? "!border-brand !bg-brand !text-wv-on-action hover:!bg-brand/90"
                : undefined
            }
            onClick={() => setHarnessID(h.id)}
          >
            {h.label}
          </Button>
        ))}
      </div>

      <div role="radiogroup" aria-label="Install scope" className="flex flex-wrap gap-2">
        {SCOPES.map(s => {
          const Icon = s.icon;
          return (
            <Button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={scope === s.value}
              size="sm"
              appearance={Appearance.Hollow}
              className={scope === s.value ? "!border-foreground/40" : "text-muted-foreground"}
              onClick={() => setScope(s.value)}
            >
              <Icon className="size-3.5" />
              {s.label}
            </Button>
          );
        })}
      </div>

      <Text className="text-2xs text-muted-foreground">
        {scope === "project" ? selected.projectDetail : selected.detail}
      </Text>

      <Text className="text-2xs text-muted-foreground">
        Copy the command, then paste your router key when the installer prompts for it.
      </Text>
      <InstallShellPicker shell={shell} onChange={setShell} />

      {origin === "" ? (
        <Text className="text-2xs text-muted-foreground">Preparing install command…</Text>
      ) : (
        <CopyBlock
          value={installCommand(harnessID, scope, origin, shell)}
          title="Copy install command"
        />
      )}
    </div>
  );
}
