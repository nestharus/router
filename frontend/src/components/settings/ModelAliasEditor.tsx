"use client";

import { Input } from "@/components/Input";
import { Text } from "@/shared/components/atoms/Text";
import { Button } from "@/shared/components/molecules/Button";
import { Appearance, Intent } from "@/shared/components/types";

import { Trash2 } from "lucide-react";

// AliasRow is the editor's working shape: the map is only formed on save, so a
// half-typed or duplicate row can exist without clobbering another entry.
type CatalogAliasModel = { model: string };

export interface AliasRow {
  model: string;
  alias: string;
}

export function aliasRowsFrom(aliases: Record<string, string> | undefined): AliasRow[] {
  return Object.entries(aliases ?? {}).map(([model, alias]) => ({ model, alias }));
}

export function aliasMapFrom(rows: AliasRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const model = row.model.trim();
    const alias = row.alias.trim();
    if (model !== "" && alias !== "") out[model] = alias;
  }
  return out;
}

// matchesCatalogID reports whether an endpoint-published ID is unambiguously
// the given catalog model under a vendor prefix (e.g. "openai-gpt-5" or
// "openai/gpt-5" for catalog "gpt-5").
function matchesCatalogID(endpointID: string, model: string): boolean {
  const id = endpointID.toLowerCase();
  const m = model.toLowerCase();
  return id === m || id.endsWith(`-${m}`) || id.endsWith(`/${m}`) || id.endsWith(`.${m}`);
}

// autoMatchRows pre-fills alias rows for catalog models the endpoint publishes
// under exactly one recognizable name. Ambiguous (multiple candidates) or
// already-mapped models are left alone rather than guessed.
export function autoMatchRows(
  models: readonly CatalogAliasModel[],
  endpointModels: string[],
  existing: AliasRow[],
): AliasRow[] {
  const taken = new Set(existing.map(r => r.model.trim()).filter(m => m !== ""));
  const added: AliasRow[] = [];
  for (const m of models) {
    if (taken.has(m.model)) continue;
    const matches = endpointModels.filter(id => matchesCatalogID(id, m.model));
    if (matches.length === 1) added.push({ model: m.model, alias: matches[0] });
  }
  return added;
}

// ModelAliasEditor maps catalog model IDs to the names a custom endpoint
// publishes them under. Routing, pricing, and analytics stay keyed by the
// catalog ID; only the outbound request carries the alias.
export function ModelAliasEditor({
  rows,
  onChange,
  models,
  idPrefix,
  endpointModels,
  onFetchModels,
  fetching,
  fetchHint,
}: {
  rows: AliasRow[];
  onChange: (rows: AliasRow[]) => void;
  models: readonly CatalogAliasModel[];
  idPrefix: string;
  // Endpoint-published model IDs, once fetched; null until then.
  endpointModels: string[] | null;
  onFetchModels?: () => void;
  fetching?: boolean;
  // Why fetching is unavailable right now (e.g. missing key/URL); shown next
  // to a disabled button.
  fetchHint?: string | null;
}) {
  const listID = `${idPrefix}-catalog-models`;
  const endpointListID = `${idPrefix}-endpoint-models`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-foreground">Model aliases (optional)</span>
        {onFetchModels != null && (
          <div className="flex items-center gap-2">
            {fetchHint != null && (
              <Text className="text-2xs text-muted-foreground">{fetchHint}</Text>
            )}
            <Button
              type="button"
              appearance={Appearance.Hollow}
              size="sm"
              onClick={onFetchModels}
              disabled={fetching || fetchHint != null}
            >
              {fetching ? "Fetching…" : "Fetch models from endpoint"}
            </Button>
          </div>
        )}
      </div>
      <datalist id={listID}>
        {models.map(m => (
          <option key={m.model} value={m.model} />
        ))}
      </datalist>
      {endpointModels != null && (
        <datalist id={endpointListID}>
          {endpointModels.map(id => (
            <option key={id} value={id} />
          ))}
        </datalist>
      )}
      {endpointModels != null && endpointModels.length === 0 && (
        <Text className="text-2xs text-muted-foreground">
          The endpoint returned no models; enter aliases manually.
        </Text>
      )}
      {rows.map((row, i) => {
        const alias = row.alias.trim();
        const unlisted =
          endpointModels != null &&
          endpointModels.length > 0 &&
          alias !== "" &&
          !endpointModels.includes(alias);
        return (
          <div key={i} className="flex flex-col gap-1">
            <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
              <Input
                id={`${idPrefix}-model-${i}`}
                list={listID}
                autoComplete="off"
                placeholder="gpt-5"
                value={row.model}
                onChange={e =>
                  onChange(rows.map((r, j) => (i === j ? { ...r, model: e.target.value } : r)))
                }
              />
              <Input
                id={`${idPrefix}-alias-${i}`}
                list={
                  endpointModels != null && endpointModels.length > 0 ? endpointListID : undefined
                }
                autoComplete="off"
                placeholder="openai-gpt-5"
                value={row.alias}
                onChange={e =>
                  onChange(rows.map((r, j) => (i === j ? { ...r, alias: e.target.value } : r)))
                }
              />
              <Button
                type="button"
                appearance={Appearance.Hollow}
                intent={Intent.Danger}
                size="icon"
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                title="Remove alias."
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            {unlisted && (
              <Text className="text-2xs text-wv-status-warning">
                “{alias}” is not in the endpoint&apos;s published model list.
              </Text>
            )}
          </div>
        );
      })}
      <div>
        <Button
          type="button"
          appearance={Appearance.Hollow}
          onClick={() => onChange([...rows, { model: "", alias: "" }])}
        >
          Add alias
        </Button>
      </div>
      <Text className="text-2xs text-muted-foreground">
        Left: the catalog model the router routes to. Right: the ID this endpoint publishes it
        under. Only the outbound request is rewritten — routing and billing stay on the catalog ID.
      </Text>
    </div>
  );
}
