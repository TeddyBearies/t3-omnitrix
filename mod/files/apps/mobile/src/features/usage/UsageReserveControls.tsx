import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ServerProviderUsageWindow,
  type UsageReserve,
} from "@t3tools/contracts";
import {
  usageReserveDraft,
  usageReserveKey,
  usageReserveStatus,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { uuidv4 } from "../../lib/uuid";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

function ReserveControl({
  environmentId,
  id,
  draft,
  current,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly draft: Omit<UsageReserve, "minimumRemaining" | "revision">;
  readonly current: UsageReserve | undefined;
  readonly now: number;
}) {
  const environment = useAtomValue(environmentPresentations.presentationsWithProvidersAtom).get(
    environmentId,
  );
  const mayWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const gt = useGT();
  const [minimum, setMinimum] = useState(String(current?.minimumRemaining ?? 20));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const canEdit =
    mayWrite &&
    environment?.connection.phase === "connected" &&
    environment.serverConfig?.environment.capabilities.usageReserves === true;
  const provider = environment?.serverConfig?.providers.find(
    ({ instanceId }) => instanceId === draft.instanceId,
  );
  const status = current ? usageReserveStatus(current, provider, now).state : null;
  const threshold = Number(minimum);
  const valid = /^\d+$/.test(minimum) && threshold >= 1 && threshold <= 100;

  async function save(remove: boolean) {
    if (!canEdit || pending.current || (!remove && !valid)) return;
    pending.current = true;
    setSaving(true);
    try {
      const result = await update({
        environmentId,
        input: {
          patch: {
            usageReserveEdits: {
              [id]: {
                expectedRevision: current?.revision ?? null,
                value: remove
                  ? null
                  : { ...draft, minimumRemaining: threshold, revision: uuidv4() },
              },
            },
          },
        },
      });
      setFailed(result._tag !== "Success");
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
      pending.current = false;
    }
  }

  return (
    <View className="gap-2 rounded-[24px] bg-grouped-card p-4">
      <Text className="text-sm font-t3-medium text-foreground">
        {provider?.displayName ?? draft.instanceId} · {draft.label} ·{" "}
        {environment?.entry.target.label}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {status === "blocked"
          ? gt("Holding new work")
          : status === "waiting"
            ? gt("Waiting for quota reading")
            : status === "accountChanged"
              ? gt("Account changed")
              : gt("Your limit stays active until you remove it.")}
      </Text>
      <AppTextInput
        accessibilityLabel={gt("Minimum quota remaining (%)")}
        keyboardType="number-pad"
        value={minimum}
        onChangeText={setMinimum}
        editable={canEdit && !saving}
        className="rounded-xl bg-screen px-3 py-2 text-foreground"
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          disabled={!canEdit || !valid || saving}
          label={gt("Save limit")}
          onPress={() => void save(false)}
        />
        {current ? (
          <Button
            size="compact"
            disabled={!canEdit || saving}
            label={gt("Remove limit")}
            onPress={() => void save(true)}
          />
        ) : null}
      </View>
      {failed ? (
        <Text className="text-sm text-danger">
          <T>Save failed. Review and retry.</T>
        </Text>
      ) : null}
    </View>
  );
}

function AccountReserve({
  environmentId,
  id,
  draft,
  now,
}: Omit<Parameters<typeof ReserveControl>[0], "current">) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  if (settings === null) return null;
  return (
    <ReserveControl
      key={settings.usageReserves[id]?.revision ?? "new"}
      environmentId={environmentId}
      id={id}
      draft={draft}
      current={settings.usageReserves[id]}
      now={now}
    />
  );
}

export function AccountUsageReserves({
  account,
  window,
  now,
}: {
  readonly account: LimitAccount;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const targets = (account.nativeTargets ?? []).flatMap(({ environmentId, provider }) => {
    const draft = usageReserveDraft(provider, window);
    return draft
      ? [{ environmentId, id: usageReserveKey(provider.instanceId, window), draft }]
      : [];
  });
  return targets.length > 0 ? (
    targets.map((target) => (
      <AccountReserve
        key={JSON.stringify([target.environmentId, target.id])}
        {...target}
        now={now}
      />
    ))
  ) : (
    <Text className="text-sm text-foreground-muted">
      <T>Usage limits require a supported account connected directly to T3.</T>
    </Text>
  );
}

function EnvironmentUsageReserves({
  environmentId,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly now: number;
}) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const [openId, setOpenId] = useState<string | null>(null);
  const gt = useGT();
  const rules = Object.entries(settings?.usageReserves ?? {});
  if (rules.length === 0) return null;
  return (
    <View className="gap-2">
      <Text className="text-sm font-t3-medium text-foreground">
        <T>Active usage limits</T>
      </Text>
      {rules.map(([id, rule]) =>
        openId === id ? (
          <ReserveControl
            key={rule.revision}
            environmentId={environmentId}
            id={id}
            draft={rule}
            current={rule}
            now={now}
          />
        ) : (
          <Button
            key={id}
            size="compact"
            label={gt("{window} · {percent}% reserve", {
              window: rule.label,
              percent: rule.minimumRemaining,
            })}
            onPress={() => setOpenId(id)}
          />
        ),
      )}
    </View>
  );
}

export function MobileUsageReserves({ now }: { readonly now: number }) {
  const environments = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  return [...environments.keys()].map((environmentId) => (
    <EnvironmentUsageReserves key={environmentId} environmentId={environmentId} now={now} />
  ));
}
