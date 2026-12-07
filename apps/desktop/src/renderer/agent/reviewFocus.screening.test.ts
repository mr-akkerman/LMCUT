// @vitest-environment jsdom
// The review focus rule in Screening: an open question is also listed as a
// card in the Briefs tab, so it can be focused and hovered there while the
// agent panel shows another tab; other kinds are not, and the card's focus
// and hover go when that tab, or the mode, goes. A brief selection and the
// review focus exclude each other there.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentActivitySnapshot, TackView } from '../../shared/agent-activity'
import { shellDocumentDefaults } from '../../shared/shell'
import { setScreeningTab, useShell } from '../shell/shellStore'
import { useAgentActivity } from './activityStore'
import { revealBrief, selectBrief, useBriefSelection } from '../state/briefSelectionStore'
import { setReviewFocus, setReviewHover, useReviewFocus } from './reviewFocus'

const tack = (id: string, patch: Partial<TackView> = {}): TackView => ({
  id, session_id: null, connection_id: 'c', client: 'C', activity_id: 'a', kind: 'question', label: 'L', body: '', status: 'open', created_at: '',
  range: { composition_id: 'root', t_us: 0, end_t_us: null }, composition_id: 'root', t_us: 0, end_t_us: null,
  outdated: false, follows: null, ...patch,
})
const snapshot = (tacks: TackView[]): AgentActivitySnapshot =>
  ({ workspace_id: 'project', revision: 1, session: null, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks })
const focus = () => useReviewFocus.getState().focus
const hover = () => useReviewFocus.getState().hover

beforeEach(() => {
  useShell.setState({ doc: { ...shellDocumentDefaults(), mode: 'screening' }, screeningTab: 'briefs' })
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useReviewFocus.setState({ focus: null, hover: null })
  useAgentActivity.getState().receive(snapshot([tack('q'), tack('note', { kind: 'note' }), tack('closed', { status: 'resolved' })]))
})
afterEach(() => {
  useReviewFocus.setState({ focus: null, hover: null })
  useBriefSelection.setState({ selectedId: null, revealed: 0, hoveredId: null })
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useShell.setState({ doc: shellDocumentDefaults(), screeningTab: 'activity' })
})

describe('the review focus on a question card in Screening', () => {
  it('focuses and hovers an open question while the Briefs tab lists it, with the panel on another tab', () => {
    setReviewHover({ kind: 'tack', id: 'q' })
    setReviewFocus({ kind: 'tack', id: 'q' })
    expect([focus(), hover()]).toEqual([{ kind: 'tack', id: 'q' }, { kind: 'tack', id: 'q' }])
  })

  it('never focuses a tack the Briefs tab does not list: another kind, a closed question', () => {
    setReviewFocus({ kind: 'tack', id: 'note' })
    expect(focus()).toBeNull()
    setReviewHover({ kind: 'tack', id: 'closed' })
    expect(hover()).toBeNull()
  })

  it('lets the card\'s focus go with the Briefs tab, and the hover on any tab switch', () => {
    setReviewFocus({ kind: 'tack', id: 'q' })
    setReviewHover({ kind: 'tack', id: 'q' })
    setScreeningTab('versions')
    expect([focus(), hover()]).toEqual([null, null])
  })

  it('lets it go when the shell leaves Screening', () => {
    setReviewFocus({ kind: 'tack', id: 'q' })
    useShell.setState({ doc: { ...useShell.getState().doc, mode: 'editing' } })
    expect(focus()).toBeNull()
  })

  it('keeps a question focused from the Tacks tab when the Briefs tab closes', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    setReviewFocus({ kind: 'tack', id: 'q' })
    setScreeningTab('activity')
    expect(focus()).toEqual({ kind: 'tack', id: 'q' })
  })
})

describe('one selection in Screening', () => {
  const brief = () => useBriefSelection.getState().selectedId

  it('a brief selected lets the focus go, the same brief picked again too; a tack focused drops the brief', () => {
    setReviewFocus({ kind: 'tack', id: 'q' })
    selectBrief('b')
    expect([brief(), focus()]).toEqual(['b', null])
    setReviewFocus({ kind: 'tack', id: 'q' })
    expect([brief(), focus()]).toEqual([null, { kind: 'tack', id: 'q' }])
    selectBrief('b')
    setReviewFocus({ kind: 'tack', id: 'q' })
    revealBrief('b')
    expect([brief(), focus()]).toEqual(['b', null])
  })

  it('keeps both in Editing, which has no brief column', () => {
    useShell.setState({ doc: { ...useShell.getState().doc, mode: 'editing' } })
    useAgentActivity.setState({ tab: 'tacks' })
    selectBrief('b')
    setReviewFocus({ kind: 'tack', id: 'q' })
    selectBrief('c')
    expect([brief(), focus()]).toEqual(['c', { kind: 'tack', id: 'q' }])
  })
})
