import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/opencode/model';
import { useSessionTurnActivity } from '@/sync/global-session-status';
import { SessionMenuItemHint } from '../../SessionMenuItemHint';
import { canStartNewLead, startNewLeadInPlace } from './newLeadInPlace';
import type { SessionMenuSlots } from './sessionMenuSlots';

type NewLeadMenuItemProps = {
  session: Session;
  Item: SessionMenuSlots['Item'];
  touch?: boolean;
  open?: (lead: Session) => void;
};

export function NewLeadMenuItem({ session, Item, touch = false, open }: NewLeadMenuItemProps): React.ReactNode {
  const { t } = useI18n();
  const running = useSessionTurnActivity(session.id) !== null;
  if (!canStartNewLead(session)) return null;
  const item = (
    <Item
      disabled={running}
      onClick={() => { void startNewLeadInPlace(session.id, t, open); }}
      className="w-full [&>svg]:me-1"
      data-session-new-lead={session.id}
    >
      <Icon name="lead" className="me-1 h-4 w-4" />
      <span className="flex min-w-0 max-w-64 flex-col">
        <span>{t('sessions.sidebar.project.actions.newLead')}</span>
        {touch && running ? <span className="typography-micro whitespace-normal">{t('sessions.sidebar.session.newLead.running')}</span> : null}
      </span>
    </Item>
  );
  if (touch) return item;
  return (
    <SessionMenuItemHint hint={t(running ? 'sessions.sidebar.session.newLead.running' : 'sessions.sidebar.session.menuHint.newLead')}>
      <span className="block">{item}</span>
    </SessionMenuItemHint>
  );
}
