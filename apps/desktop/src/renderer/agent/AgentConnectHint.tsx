// "No agent connected" and the way to connect one: the hint card and the
// connection settings dialog it opens. The Activity view and Screening's
// column both show it; whether to is `noAgentConnected`'s.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppDialog } from '../components/AppDialog'
import { AgentSection } from '../settings/AgentSection'
import { useAgentActivity } from './activityStore'
import { noAgentConnected, useAgentConnections } from './agentConnections'
import './activity.css'

/** The connection settings (Settings → Agent) in a dialog of their own. */
export function AgentConnectDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  return <AppDialog title={t('agent_panel.connection_settings')} onClose={onClose} panelClassName="agent-connect-dialog">
    <div className="agent-connect-dialog-body"><AgentSection /></div></AppDialog>
}

interface AgentConnectHintProps {
  /** What a connected agent would do for the surface showing the hint. */
  hintKey: string
  onConnect: () => void
  className?: string
  testId: string
}

export function AgentConnectHint({ hintKey, onConnect, className, testId }: AgentConnectHintProps) {
  const { t } = useTranslation()
  return <div className={className ? `agent-connect-hint ${className}` : 'agent-connect-hint'} data-testid={testId}>
    <p className="agent-connect-hint-title">{t('agent_panel.not_connected')}</p>
    <p>{t(hintKey)}</p>
    <button type="button" onClick={onConnect}>{t('agent_panel.connect')}</button></div>
}

/** The hint with its own poll and dialog, for a surface that has neither:
 *  nothing until main has answered, gone once a client registers. */
export function AgentConnectBanner({ hintKey, className, testId }: Omit<AgentConnectHintProps, 'onConnect'>) {
  const connections = useAgentConnections()
  const sessionOpen = useAgentActivity(s => s.snapshot?.session != null)
  const [open, setOpen] = useState(false)
  return <>
    {noAgentConnected(connections, sessionOpen) && <AgentConnectHint hintKey={hintKey} onConnect={() => setOpen(true)} testId={testId} {...(className ? { className } : {})} />}
    {open && <AgentConnectDialog onClose={() => setOpen(false)} />}
  </>
}
