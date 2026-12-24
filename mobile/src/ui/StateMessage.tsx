import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import type { IconName } from "./Icon";

interface Props {
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  /** A second, smaller choice under it. */
  quietAction?: { label: string; onPress: () => void };
  /** An error: VoiceOver says it as soon as it shows. */
  alert?: boolean;
  /** The icon in its box (an error's is the alert mark). */
  icon?: IconName;
}

/**
 * An empty, error or not-allowed state: App v8's empty state (EmptyState: an optional icon, a heading, a line and
 * one action, a 40 outline button; `quietAction` is a smaller one under it, for a page that needs both).
 */
export function StateMessage({ title, body, action, quietAction, alert = false, icon }: Props) {
  return (
    <EmptyState
      icon={icon ?? (alert ? "alert" : undefined)}
      title={title}
      body={body}
      alert={alert}
      actions={
        action || quietAction ? (
          <>
            {action ? <Button hug size="m" variant="outline" label={action.label} onPress={action.onPress} /> : null}
            {quietAction ? <Button hug size="s" variant="outline" label={quietAction.label} onPress={quietAction.onPress} /> : null}
          </>
        ) : undefined
      }
    />
  );
}
