// @vitest-environment jsdom
// The retime command opens the rate field of the clip it names, whether the
// field is on screen already or mounts after the request, and only once.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import i18n from '../i18n';
import { RetimeFields } from './RetimeFields';
import { openRetimeForSelection, useRateEditRequest } from '../commands/retimeCommands';
import { useProjectStore } from '../state/projectStore';
import { clearLayerSelection, setLayerSelection } from '../state/selectionStore';
import { summaryFixture } from '../testing/summaryFixture';
import type { LayerSummary, TrackSummary } from '../ipc';

function clip(id: string): LayerSummary {
  return { id, label: id, kind: 'VideoClip', enabled: true, locked: false, effects: [], color_hint: '',
    t_start_us: 0, t_end_us: 2_000_000, params: { kind: 'VideoClip', src_in_us: 0, src_out_us: 2_000_000 },
  } as unknown as LayerSummary;
}
const A = clip('a');
const B = clip('b');

beforeEach(async () => {
  await i18n.changeLanguage('en-US');
  const tracks = [A, B].map((l, i) => ({ id: `t${i}`, label: null, enabled: true, locked: false, layers: [l] })) as TrackSummary[];
  useProjectStore.getState().apply(summaryFixture({ root: { tracks, duration_us: 10_000_000 } }));
});
afterEach(() => {
  cleanup();
  clearLayerSelection();
  useRateEditRequest.setState({ layerId: null });
  useProjectStore.getState().apply(null);
});

const field = (layer: LayerSummary) =>
  <RetimeFields layer={layer} disabled={false} onMutated={vi.fn()} fpsNum={30} fpsDen={1} />;
const rateBox = () => screen.queryByRole('textbox', { name: 'Speed' });

it('opens the rate field of the selected clip already on screen', () => {
  setLayerSelection('a', ['a']);
  render(field(A));
  expect(rateBox()).toBeNull();
  act(() => openRetimeForSelection());
  expect(rateBox()).not.toBeNull();
  expect(useRateEditRequest.getState().layerId).toBeNull();
});

it('opens it on a field that mounts after the request', () => {
  setLayerSelection('a', ['a']);
  act(() => openRetimeForSelection());
  render(field(A));
  expect(rateBox()).not.toBeNull();
});

it('leaves another clip\'s field closed', () => {
  setLayerSelection('a', ['a']);
  render(field(B));
  act(() => openRetimeForSelection());
  expect(rateBox()).toBeNull();
});
